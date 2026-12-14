import {describe, expect, test} from "bun:test";
import {ArcaApiError, ArcaClient} from "../src";
import {DEFAULT_USER_AGENT, formBody, Http} from "../src/internal/http.ts";
import {paginateItems} from "../src/internal/paginate.ts";
import {fetchWithSso, mergeCookies, parseHiddenInputs} from "../src/internal/webform.ts";

interface RecordedCall {
    method: string;
    url: string;
    headers: Headers;
    body?: string;
}

interface MockResponse {
    status?: number;
    body?: string;
    headers?: Record<string, string>;
}

function mockFetch(handler: (req: RecordedCall) => MockResponse) {
    const calls: RecordedCall[] = [];
    const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        const call: RecordedCall = {
            method: req.method,
            url: req.url,
            headers: req.headers,
            body: req.body ? await new Response(req.body).text() : undefined,
        };
        calls.push(call);
        const res = handler(call);
        return new Response(res.body ?? "", {status: res.status ?? 200, headers: res.headers});
    };
    return {calls, fn};
}

describe("http", () => {
    test("인증, 디바이스 헤더 주입, 응답 X-Device-Token 갱신, 빈 응답 처리", async () => {
        const m = mockFetch((req) => req.url.endsWith("/empty")
            ? {status: 204}
            : {body: "{}", headers: {"X-Device-Token": "rotated"}});
        const http = new Http({token: "T", fetch: m.fn});

        await http.api.get("/api/v2/me").json();
        expect(m.calls[0]!.headers.get("Authorization")).toBe("Bearer T");
        expect(m.calls[0]!.headers.get("X-Device-Token")).toBeTruthy();
        expect(m.calls[0]!.headers.get("User-Agent")).toBe(DEFAULT_USER_AGENT);
        expect(http.deviceToken).toBe("rotated");

        expect(await http.api.post("/empty").json()).toBeUndefined();
    });

    test("API 에러를 ArcaApiError로 래핑 (JSON, 차단, 텍스트 본문)", async () => {
        const jsonErr = mockFetch(() => ({
            status: 403,
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({message: "차단됨", blocked: {description: "도배"}}),
        }));
        const e1 = await new Http({fetch: jsonErr.fn}).api.get("/x").json().catch((e: unknown) => e);
        expect(e1).toBeInstanceOf(ArcaApiError);
        if (e1 instanceof ArcaApiError) {
            expect(e1.status).toBe(403);
            expect(e1.message).toBe("차단됨");
            expect(e1.response?.blocked?.description).toBe("도배");
        }

        const htmlErr = mockFetch(() => ({status: 502, body: "<html>Bad Gateway</html>"}));
        const e2 = await new Http({fetch: htmlErr.fn}).api.get("/x").json().catch((e: unknown) => e);
        expect(e2).toBeInstanceOf(ArcaApiError);
        if (e2 instanceof ArcaApiError) {
            expect(e2.status).toBe(502);
            expect(e2.response).toBeNull();
        }
    });

    test("web 인스턴스는 인증 헤더를 생략하고 4xx에서도 throw하지 않음", async () => {
        const m = mockFetch(() => ({status: 403, body: "forbidden"}));
        const res = await new Http({token: "SECRET", fetch: m.fn}).web.get("/page");
        expect(res.status).toBe(403);
        expect(m.calls[0]!.headers.get("Authorization")).toBeNull();
        expect(m.calls[0]!.headers.get("X-Device-Token")).toBeNull();
    });

    test("formBody는 null/undefined를 제외하고 배열은 동일 키로 반복", () => {
        const body = formBody({a: "1", skip1: undefined, skip2: null, items: ["x", "y"]});
        expect(body.toString()).toBe("a=1&items=x&items=y");
    });
});

describe("paginate", () => {
    test("next 커서를 따라 순회하고 커서 소진, 중복 시 종료", async () => {
        let i = 0;
        const pages = [
            {items: [1, 2], next: {after: "c1"}},
            {items: [3], next: {after: "c1"}}, // 중복 커서 -> 종료
        ];
        const m = mockFetch(() => ({body: JSON.stringify(pages[i++])}));
        const http = new Http({fetch: m.fn});

        const out: number[] = [];
        for await (const item of paginateItems<number>(http, "/list", {limit: 2}, (j) => j as {items: number[]; next?: Record<string, string>})) {
            out.push(item);
        }
        expect(out).toEqual([1, 2, 3]);
        expect(m.calls).toHaveLength(2);
        expect(new URL(m.calls[0]!.url).searchParams.get("limit")).toBe("2");
        expect(new URL(m.calls[1]!.url).searchParams.get("after")).toBe("c1");
    });
});

describe("webform", () => {
    test("mergeCookies, parseHiddenInputs", () => {
        expect(mergeCookies("a=1; b=2", "b=9; c=3")).toBe("a=1; b=9; c=3");
        const html = `<input type="hidden" name="_csrf" value="c1"><input value="v2" type="hidden" name="slug">`;
        expect(parseHiddenInputs(html)).toEqual({_csrf: "c1", slug: "v2"});
    });

    test("fetchWithSso: 세션 캐시 재사용, 만료 시 재발급, 토큰 변경 시 무효화, CF 차단 감지", async () => {
        let expireNext = false;
        let cfBlock = false;
        let ssoCount = 0;
        const m = mockFetch((req) => {
            if (req.url.includes("/api/app/sso-token")) {
                ssoCount++;
                return {body: `{"token":"sso-${ssoCount}"}`};
            }
            if (req.url.includes("/sso?")) {
                return {status: 302, headers: {"set-cookie": `arca.at=sess-${ssoCount}; path=/`}};
            }
            if (cfBlock) return {body: "<title>Just a moment...</title>"};
            if (expireNext) {
                expireNext = false;
                return {body: "<p>expired</p>"};
            }
            return {body: `<input type="hidden" name="_csrf" value="ok">`};
        });
        const http = new Http({token: "T1", fetch: m.fn});

        await fetchWithSso(http, "/form");
        await fetchWithSso(http, "/form"); // 캐시 히트
        expect(ssoCount).toBe(1);

        expireNext = true;
        await fetchWithSso(http, "/form"); // _csrf 없음 -> 재인증
        expect(ssoCount).toBe(2);

        http.token = "T2";
        await fetchWithSso(http, "/form"); // 토큰 변경 -> 캐시 무효화
        expect(ssoCount).toBe(3);

        cfBlock = true;
        const err = await fetchWithSso(http, "/form").catch((e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        expect(String(err)).toContain("Cloudflare");
    });
});

describe("auth", () => {
    test("login 시 토큰 자동 반영, logout 시 토큰 해제", async () => {
        const m = mockFetch((req) => req.url.endsWith("/login")
            ? {body: JSON.stringify({username: "u", nickname: "n", token: "TOK"})}
            : {status: 204});
        const arca = new ArcaClient({fetch: m.fn});

        const user = await arca.auth.login("u", "pw");
        expect(user.token).toBe("TOK");
        expect(arca.token).toBe("TOK");
        expect(m.calls[0]!.method).toBe("POST");
        expect(m.calls[0]!.body).toBe("username=u&password=pw");

        await arca.auth.logout();
        expect(arca.token).toBeNull();
    });
});

describe("channel", () => {
    test("postArticle: form body, 16자리 hex 토큰 자동 생성, 제목 줄바꿈 제거, slug 인코딩", async () => {
        const m = mockFetch(() => ({body: JSON.stringify({slug: "a b", articleId: 99})}));
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        const res = await arca.channel("a b").postArticle({title: "line1\r\nline2", content: "<p>hi</p>", category: "일반"});
        expect(res).toEqual({slug: "a b", articleId: 99});
        expect(m.calls[0]!.method).toBe("POST");
        expect(m.calls[0]!.url).toBe("https://arca.live/api/app/article/a%20b");
        const params = new URLSearchParams(m.calls[0]!.body);
        expect(params.get("token")).toMatch(/^[a-f0-9]{16}$/);
        expect(params.get("contentType")).toBe("html");
        expect(params.get("title")).toBe("line1line2");
        expect(params.get("category")).toBe("일반");
    });

    test("uploadImages: 동일 토큰으로 purpose=article 멀티파트 업로드, URL 누락 시 에러", async () => {
        let n = 0;
        const m = mockFetch(() => ({body: JSON.stringify({idx: ++n, url: `//ac.arca.live/${n}.webp`})}));
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        const {token, urls} = await arca.channel("b").uploadImages([
            new File(["a"], "a.webp"),
            new Blob(["b"]),
        ]);
        expect(token).toMatch(/^[a-f0-9]{16}$/);
        expect(urls).toEqual(["//ac.arca.live/1.webp", "//ac.arca.live/2.webp"]);
        expect(m.calls[0]!.url).toBe("https://arca.live/api/app/upload");
        expect(m.calls[0]!.body).toContain(`name="token"\r\n\r\n${token}`);
        expect(m.calls[0]!.body).toContain(`name="purpose"\r\n\r\narticle`);
        expect(m.calls[0]!.body).toContain(`filename="a.webp"`);
        expect(m.calls[1]!.body).toContain(`filename="upload"`);

        const bad = mockFetch(() => ({body: JSON.stringify({idx: 1})}));
        const err = await new ArcaClient({fetch: bad.fn}).channel("b").uploadImages([new Blob(["x"])]).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ArcaApiError);
    });

    test("blockUser, batchInfo는 POST form body로 전송", async () => {
        const m = mockFetch(() => ({body: "{}"}));
        const ch = new ArcaClient({token: "T", fetch: m.fn}).channel("b");

        await ch.blockUser({type: "article", dataId: 42, until: 3600, description: "도배"});
        await ch.batchInfo({articleIds: [1, 2, 3], action: "delete"});

        expect(m.calls[0]!.url).toBe("https://arca.live/api/app/channels/b/users/block");
        expect(new URLSearchParams(m.calls[0]!.body).get("dataId")).toBe("42");
        expect(m.calls[1]!.url).toBe("https://arca.live/api/app/info/batch/b");
        const batch = new URLSearchParams(m.calls[1]!.body);
        expect(batch.get("articleIds")).toBe("1, 2, 3");
        expect(batch.get("action")).toBe("delete");
    });
});

describe("article", () => {
    test("rate, disableNotification, editArticle은 PATCH form, deleteArticle은 PUT form, 관리 토글은 value 1/-1", async () => {
        const m = mockFetch(() => ({body: JSON.stringify({id: 1, ratingUp: 1, ratingDown: 0, ratingUpIp: 0, ratingDownIp: 0})}));
        const art = new ArcaClient({token: "T", fetch: m.fn}).channel("b").article(1);

        await art.rate(1, "cf-tok");
        await art.disableNotification(1);
        await art.editArticle({title: "수정\n제목", content: "<p>x</p>", token: "abcd1234abcd1234"});
        await art.deleteArticle();
        await art.setNotice(true);
        await art.setNotice(false);
        await art.setHeadline(false);
        await art.setLive(true);
        await art.resetRating(-1);

        expect(m.calls.map(c => c.method)).toEqual(["PATCH", "PATCH", "PATCH", "PUT", "PUT", "PUT", "PUT", "PUT", "PUT"]);
        expect(m.calls.slice(4).map(c => c.url)).toEqual([
            "https://arca.live/api/app/article/b/1/notice?value=1",
            "https://arca.live/api/app/article/b/1/notice?value=-1",
            "https://arca.live/api/app/article/b/1/setHeadline?value=-1",
            "https://arca.live/api/app/article/b/1/setLive?value=1",
            "https://arca.live/api/app/article/b/1/resetRating?value=-1",
        ]);
        expect(new URLSearchParams(m.calls[0]!.body).get("cf-turnstile-response")).toBe("cf-tok");
        expect(m.calls[1]!.body).toBe("value=1");
        const edit = new URLSearchParams(m.calls[2]!.body);
        expect(edit.get("contentType")).toBe("html");
        expect(edit.get("title")).toBe("수정제목");
        expect(m.calls[3]!.body).toBe("password=");
    });
});

describe("comments", () => {
    test("생성(텍스트, 아카콘, 콤보, 음성), 수정(PATCH), 삭제(PUT), 알림 끄기(PATCH), 커서 순회", async () => {
        const m = mockFetch((req) => req.method === "GET"
            ? {body: JSON.stringify(req.url.includes("since=2") ? [] : [{id: 1}, {id: 2}])}
            : {body: JSON.stringify({id: 10})});
        const comments = new ArcaClient({token: "T", fetch: m.fn}).channel("b").article(1).comments();

        await comments.create({content: "안녕"});
        await comments.createEmoticon(100, 200, {parentId: 5});
        await comments.createComboEmoticon([[1, 2], [3, 4]]);
        await comments.createVoice(77);
        await comments.edit(10, {content: "수정"});
        await comments.delete(10);
        await comments.disableNotification(10, 1);

        expect(m.calls.map(c => c.method)).toEqual(["POST", "POST", "POST", "POST", "PATCH", "PUT", "PATCH"]);
        expect(new URLSearchParams(m.calls[0]!.body).get("contentType")).toBe("text");

        const emo = new URLSearchParams(m.calls[1]!.body);
        expect(emo.get("contentType")).toBe("emoticon");
        expect(emo.get("emoticonId")).toBe("100");
        expect(emo.get("attachmentId")).toBe("200");
        expect(emo.get("parentId")).toBe("5");

        const combo = new URLSearchParams(m.calls[2]!.body);
        expect(combo.get("contentType")).toBe("combo_emoticon");
        expect(combo.get("combolist")).toBe("[[1, 2], [3, 4]]");

        const voice = new URLSearchParams(m.calls[3]!.body);
        expect(voice.get("contentType")).toBe("voicecomment");
        expect(voice.get("attachmentId")).toBe("77");

        expect(new URLSearchParams(m.calls[4]!.body).get("contentType")).toBe("text");
        expect(m.calls[5]!.body).toBe("password=");
        expect(m.calls[6]!.body).toBe("value=1");

        const ids: number[] = [];
        for await (const c of comments.commentPages({limit: 2})) ids.push(c.id);
        expect(ids).toEqual([1, 2]);
    });
});

describe("notifications & misc", () => {
    test("notifications.read 배열 직렬화, misc.createVote 항목 반복 인코딩, misc.textAd 쿼리", async () => {
        const m = mockFetch(() => ({body: JSON.stringify({result: true})}));
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        await arca.notifications.read("delete", ["a", "b"]);
        await arca.misc.createVote({title: "투표", items: ["A", "B"], votePermission: 1});
        await arca.misc.textAd(3);

        const notif = new URLSearchParams(m.calls[0]!.body);
        expect(notif.get("action")).toBe("delete");
        expect(notif.get("tokens")).toBe("a,b");

        const vote = new URLSearchParams(m.calls[1]!.body);
        expect(vote.getAll("vote_items")).toEqual(["A", "B"]);
        expect(vote.get("votePermission")).toBe("1");

        expect(m.calls[2]!.url).toBe("https://arca.live/api/textad?t=3");
    });
});

describe("reports", () => {
    const formHtml = `
        <form id="article_write_form">
            <input type="hidden" name="_csrf" value="csrf-1">
            <input type="hidden" name="slug" value="b">
            <input type="hidden" name="report_type" value="local">
            <select name="category_code">
                <option value="0A">도배</option>
                <option value="0B">기타</option>
            </select>
        </form>
    `;

    test("form 파싱, submit 카테고리 매칭 및 255자 초과 검증, 서버 에러 래핑", async () => {
        let submitStatus = 302;
        const m = mockFetch((req) => {
            if (req.url.includes("/api/app/sso-token")) return {body: `{"token":"sso"}`};
            if (req.url.includes("/sso?")) return {status: 302, headers: {"set-cookie": "arca.at=ck; path=/"}};
            if (req.method === "POST") {
                return submitStatus === 302
                    ? {status: 302}
                    : {status: submitStatus, body: `<p class="pre-wrap">이미 신고했습니다.</p>`};
            }
            return {body: formHtml};
        });
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        const parsed = await arca.reports.form("article", 123);
        expect(parsed.slug).toBe("b");
        expect(parsed.categories).toEqual([{code: "0A", label: "도배"}, {code: "0B", label: "기타"}]);

        const tooLong = await arca.reports.submit("article", 123, {description: "a".repeat(256)}).catch((e: unknown) => e);
        expect(tooLong).toBeInstanceOf(Error);
        expect(String(tooLong)).toContain("255");

        await arca.reports.submit("article", 123, {category: "기타", description: "사유"});
        const post = m.calls.find(c => c.method === "POST")!;
        const body = new URLSearchParams(post.body);
        expect(body.get("category_code")).toBe("0B");
        expect(body.get("_csrf")).toBe("csrf-1");
        expect(body.get("description")).toBe("사유");

        submitStatus = 409;
        const err = await arca.reports.submit("article", 123, {description: "중복"}).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ArcaApiError);
        if (err instanceof ArcaApiError) {
            expect(err.status).toBe(409);
            expect(err.message).toBe("이미 신고했습니다.");
        }
    });
});

describe("admin", () => {
    const user = (filter: string, text = filter.split("#")[0], icon = "bi-person-fill", title = "계정") =>
        `<span class="user-info "><a href="/u/@x" data-filter="${filter}">${text}</a><span class="zero-at-one-space">&nbsp;</span><span class="user-icon ${icon}" title="${title}"></span></span>`;
    const fixed = user("writer", "writer", "bi-check-circle-fill user-fixed", "고정닉");
    const account = user("boss#2");
    const manager = user("boss#2", "boss", "bi-check-circle-fill user-fixed user-manager", "매니저");
    const assistant = user("helper#3", "helper", "bi-person-fill user-assistants", "부매니저");
    const bad = user("bad#9");
    const anon = `<span class="user-info "><span data-filter="ㅇㅇ, 14.7">ㅇㅇ</span> <small>(14.7)</small></span>`;
    const boss = {nickname: "boss", uid: 2, badges: []};
    const bossManager = {nickname: "boss", uid: 2, badges: ["user-fixed", "user-manager"]};
    const helper = {nickname: "helper", uid: 3, badges: ["user-assistants"]};
    const dt = (d: string) => `<time datetime="${d}.000Z" data-format="short">15:34</time><time datetime="${d}.000Z" data-format="Y-m-d H:i:s" class="fulldatetime right"></time>`;
    const search = (calls: RecordedCall[], path: string) => calls.filter(c => new URL(c.url).pathname === path).map(c => new URL(c.url).search);

    /** SSO 사전 단계 응답. 해당하지 않는 요청이면 undefined. */
    const sso = (req: RecordedCall): MockResponse | undefined => {
        if (req.url.includes("/api/app/sso-token")) return {body: `{"token":"sso"}`};
        if (req.url.includes("/sso?")) return {status: 302, headers: {"set-cookie": "arca.at=ck; path=/"}};
        return undefined;
    };

    const reportList = `
        <nav><div class="nav nav-tabs" id="nav-tab" role="tablist">
            <a href="/app-webview/reports/b/test" class="nav-link active">전체</a>
            <a href="/app-webview/reports/b/test?category=0A1" class="nav-link">1) 채널 주제와 부적합</a>
            <a href="/app-webview/reports/b/test?category=0B2" class="nav-link">2) 탭 및 제목표기 미준수</a>
        </div></nav>
        <div class="table-responsive p-0"><table class="table"><thead><tr><th>신고날짜</th></tr></thead><tbody>
            <tr><td><time datetime="2026-12-13T11:04:03.000Z" data-format="Y-m-d H:i:s"></time></td><td><a href="/app-webview/b/test/501"><span>게시글(501)</span></a></td><td>${fixed}</td><td>${account}</td><td>완</td><td>${manager}</td><td><a href="/app-webview/reports/b/test/A1B2C3">조회하기</a></td></tr>
            <tr><td><time datetime="2026-12-12T10:00:00.000Z" data-format="Y-m-d H:i:s"></time></td><td><a href="/app-webview/b/test/502/601#c_601"><span>게시글(502)의 댓글(601)</span></a></td><td>${anon}</td><td>${assistant}</td><td>대기</td><td></td><td><a href="/app-webview/reports/b/test/D4E5F6">조회하기</a></td></tr>
        </tbody></table></div>
        <a class="btn btn-arca btn-sm" href="/app-webview/reports/b/test?l=100&amp;o=100" title="이전 내역 조회">이전 내역 조회</a>
    `;

    const reportDetail = `
        <h1>신고 내용</h1><div class="pe-3"><table class="table">
            <tr><th>신고 코드</th><td>A1B2C3</td></tr>
            <tr><th>신고 채널</th><td><a href="/b/test" class="text-colored-link" title="신고 채널">test</a></td></tr>
            <tr><th>신고 유형</th><td>COMMENT</td></tr>
            <tr><th>대상</th><td><a href="/app-webview/b/test/502/601#c_601" class="text-colored-link" title="대상">게시글(502)의 댓글(601)</a></td></tr>
            <tr><th>작성자명</th><td>${anon}</td></tr>
            <tr><th>최초 신고 시각</th><td><time datetime="2026-12-12T10:00:00.000Z" data-format="Y-m-d H:i:s">2026-12-12 10:00:00</time></td></tr>
            <tr><th>총 신고된 횟수</th><td>2번</td></tr>
            <tr><th rowspan="2">신고 사유</th></tr>
            <tr><td>${account} | <span>[1) 채널 주제와 부적합] | </span><span>사유 하나 </span></td></tr>
            <tr><td>${assistant} | <span>[5) 광고, 도배] | </span><span>사유 둘 </span></td></tr>
            <tr><th>처리 상태</th><td><span class="badge text-bg-success">완료</span></td></tr>
            <tr><th>처리자</th><td>${manager}</td></tr>
            <tr><th>조치 결과 답변</th><td>삭제</td></tr>
            <tr><th>조치</th><td></td></tr>
            <tr><td colspan="2"><button class="btn btn-danger btn-action" value="code-del" type="button">삭제</button><button class="btn btn-danger btn-action" value="code-ban1d" type="button">1일 차단</button><button class="btn btn-danger btn-action" value="code-global" type="button">12시간 전체차단 및 삭제</button></td></tr>
        </table>
        <div id="predict_prcoess_result" hidden><form method="post" action="/app-webview/reports/process/A1B2C3"><input type="hidden" name="_csrf" value="csrf-1"><input type="hidden" name="token" value=""><button class="btn btn-primary" id="fire">전송</button></form></div></div>
        <script>
  var actions = [{"code":"code-del","title":"삭제","is_should_be_delete":true,"is_should_be_block":false,"block_duration":null,"is_should_be_global_block":false,"global_block_duration":0},{"code":"code\\u002Dban1d","title":"1일 차단","is_should_be_delete":true,"is_should_be_block":true,"block_duration":24,"is_should_be_global_block":false,"global_block_duration":0},{"code":"code-global","title":"12시간 전체차단 및 삭제","is_should_be_delete":true,"is_should_be_block":false,"block_duration":null,"is_should_be_global_block":true,"global_block_duration":12}]
  $(".btn-action").click(function (e) {});
        </script>
    `;

    const auditList = `
        <form method="post" action="/b/test/batch"><input type="hidden" name="_csrf" value="csrf-1"><input type="hidden" name="action" value="block">
        <ul class="board-audit-list">
            <li><label><input type="checkbox" class="batch-check-all"> 전체선택</label></li>
            <li id="audit-9004"><input type="checkbox" disabled><time datetime="2026-12-14T10:00:00.000Z" data-format="Y-m-d H:i:s">2026-12-14 10:00:00</time><span>1.2.***.***/32</span><i> 댓글 편집 (<a href="/b/test/501/602#c_602">게시물 501#602</a>) </i></li>
            <li id="audit-9003"><input type="checkbox" disabled><time datetime="2026-12-13T10:00:00.000Z" data-format="Y-m-d H:i:s">2026-12-13 10:00:00</time><span>${assistant}</span><i> ${bad} 사용자를 <time datetime="2026-12-20T15:34:34.000Z">2026-12-20 15:34:34</time> 까지 차단 (<a href="/b/test/503">게시물 503</a>) (비틱) </i></li>
            <li id="audit-9002"><input type="checkbox" name="articleIds" value="504" class="batch-check"><time datetime="2026-12-12T10:00:00.000Z" data-format="Y-m-d H:i:s">2026-12-12 10:00:00</time><span>${manager}</span><i> 게시물 삭제 (<a href="/b/test/504">게시물 504</a>) </i></li>
            <li id="audit-9001"><input type="checkbox" name="logIds" value="9001" class="batch-check"><time datetime="2026-12-11T10:00:00.000Z" data-format="Y-m-d H:i:s">2026-12-11 10:00:00</time><span>${account}</span><i> 기록 남기기 (동작: 비추천, 규칙: "비추수집기(7일)"에 의해) </i></li>
        </ul> <a href="?&before=9001" class="btn btn-arca">다음 &rsaquo;</a></form>
    `;

    const blockedUser = `<div class="blocked-item" id="blocked-701"><header><span class="target">${bad}</span><div class="dateinfo"><span class="extendableDatetime">${dt("2026-12-13T15:34:34")}</span> ~ <span class="extendableDatetime">${dt("2026-12-20T15:34:34")}</span></div></header><main><a href="/b/test/503"> 비틱 </a></main><footer class="clearfix">${assistant}<div class="right"><a href="/b/test/unblock/701?_csrf=csrf-1"><span class="text-danger">해제</span></a></div></footer></div>`;
    const blockedIp = `<div class="blocked-item" id="blocked-702"><header><span class="target">1.2.***.***/32</span><div class="dateinfo"><span class="extendableDatetime">${dt("2026-12-01T00:00:00")}</span> ~ <span class="extendableDatetime">${dt("2026-12-08T00:00:00")}</span></div></header><main>도배</main><footer class="clearfix">${manager}<div class="right"><a href="/b/test/unblock/702?_csrf=csrf-1"><span class="text-danger">해제</span></a></div></footer></div>`;
    const blockedPage = (items: string) => `<div class="pe-3"><div class="overflow-auto" style="margin: 0 -1rem"><div class="channel-blocked-list">${items}</div></div><a href="?before=702" class="btn">다음 페이지</a></div>`;

    test("reports: 목록/카테고리/다음 쿼리 파싱, SSO 세션 쿠키 재사용", async () => {
        const m = mockFetch((req) => {
            const pre = sso(req);
            if (pre) return pre;
            return {body: req.url.includes("p=false") ? `<table class="table"><tbody></tbody></table>` : reportList};
        });
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        expect(await arca.admin.reports("test")).toEqual({
            items: [
                {
                    id: "A1B2C3", date: "2026-12-13T11:04:03.000Z", type: "article", articleId: 501,
                    author: {nickname: "writer", badges: ["user-fixed"]}, reporter: boss, status: "완", handler: bossManager,
                },
                {
                    id: "D4E5F6", date: "2026-12-12T10:00:00.000Z", type: "comment", articleId: 502, commentId: 601,
                    author: {nickname: "ㅇㅇ", ip: "14.7", badges: []}, reporter: helper, status: "대기", handler: null,
                },
            ],
            categories: [{code: "0A1", label: "1) 채널 주제와 부적합"}, {code: "0B2", label: "2) 탭 및 제목표기 미준수"}],
            next: {limit: 100, offset: 100},
        });

        // `_csrf` 없는 페이지도 허용, 두 번째 조회부터는 캐시된 세션 쿠키로 GET
        expect(await arca.admin.reports("test", {category: "0A1", processed: false})).toEqual({items: [], categories: [], next: null});
        expect(search(m.calls, "/app-webview/reports/b/test")).toEqual(["", "?category=0A1&p=false"]);
        expect(m.calls[m.calls.length - 1]!.headers.get("cookie")).toBe("arca.at=ck");
    });

    test("report: 상세 (사유, 실행 가능 액션 메타) 파싱", async () => {
        const m = mockFetch(req => sso(req) ?? {body: reportDetail});
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        expect(await arca.admin.report("test", "A1B2C3")).toEqual({
            id: "A1B2C3",
            date: "2026-12-12T10:00:00.000Z",
            type: "comment",
            articleId: 502,
            commentId: 601,
            author: {nickname: "ㅇㅇ", ip: "14.7", badges: []},
            count: 2,
            reasons: [
                {reporter: boss, category: "1) 채널 주제와 부적합", description: "사유 하나"},
                {reporter: helper, category: "5) 광고, 도배", description: "사유 둘"},
            ],
            status: "완료",
            handler: bossManager,
            result: "삭제",
            actions: [
                {code: "code-del", title: "삭제", deletes: true, blockHours: null, globalBlockHours: null},
                {code: "code-ban1d", title: "1일 차단", deletes: true, blockHours: 24, globalBlockHours: null},
                {code: "code-global", title: "12시간 전체차단 및 삭제", deletes: true, blockHours: null, globalBlockHours: 12},
            ],
        });
        expect(m.calls[m.calls.length - 1]!.url).toBe("https://arca.live/app-webview/reports/b/test/A1B2C3");
    });

    test("processReport: 폼 POST와 서버 에러 래핑", async () => {
        let status = 302;
        const m = mockFetch((req) => {
            const pre = sso(req);
            if (pre) return pre;
            if (req.method === "POST") return status === 302 ? {status} : {status, body: `<p class="pre-wrap">권한이 없습니다.</p>`};
            return {body: reportDetail};
        });
        const arca = new ArcaClient({token: "T", fetch: m.fn});
        const posts = () => m.calls.filter(c => c.method === "POST");

        await arca.admin.processReport("test", "A1B2C3", "code-ban1d", {blockDescription: "사유", notify: true});
        expect(posts()[0]!.url).toBe("https://arca.live/app-webview/reports/process/A1B2C3");
        expect(posts()[0]!.headers.get("cookie")).toBe("arca.at=ck");
        expect(posts()[0]!.headers.get("content-type")).toContain("application/x-www-form-urlencoded");
        expect(Object.fromEntries(new URLSearchParams(posts()[0]!.body))).toEqual({
            _csrf: "csrf-1", token: "", process_action_code: "code-ban1d", block_description: "사유", result_notification: "on",
        });

        status = 403;
        const err = await arca.admin.processReport("test", "A1B2C3", "code-del").catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ArcaApiError);
        if (err instanceof ArcaApiError) {
            expect(err.status).toBe(403);
            expect(err.message).toBe("권한이 없습니다.");
        }
        // notify 생략 시 result_notification 필드도 생략
        expect(Object.fromEntries(new URLSearchParams(posts()[1]!.body))).toEqual({
            _csrf: "csrf-1", token: "", process_action_code: "code-del", block_description: "",
        });
    });

    test("audit: 항목/다음 커서/필터 쿼리, auditPages 빈 페이지에서 종료", async () => {
        const m = mockFetch((req) => {
            const pre = sso(req);
            if (pre) return pre;
            return {body: req.url.includes("before=9001") ? `<form method="post" action="/b/test/batch"><input type="hidden" name="_csrf" value="csrf-1"><ul class="board-audit-list"></ul></form>` : auditList};
        });
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        const page = await arca.admin.audit("test", {type: "article-delete", preview: true});
        expect(page.next).toEqual({type: "article-delete", preview: true, before: 9001});
        expect(page.items).toEqual([
            {
                id: 9004, date: "2026-12-14T10:00:00.000Z", actor: {nickname: "1.2.***.***/32", ip: "1.2.***.***/32", badges: []},
                action: "댓글 편집 (게시물 501#602)", articleId: 501, commentId: 602,
            },
            {
                id: 9003, date: "2026-12-13T10:00:00.000Z", actor: helper,
                action: "bad 사용자를 2026-12-20 15:34:34 까지 차단 (게시물 503) (비틱)", articleId: 503,
            },
            {
                id: 9002, date: "2026-12-12T10:00:00.000Z", actor: bossManager, action: "게시물 삭제 (게시물 504)",
                articleId: 504, target: {kind: "articleIds", id: 504},
            },
            {
                id: 9001, date: "2026-12-11T10:00:00.000Z", actor: boss,
                action: `기록 남기기 (동작: 비추천, 규칙: "비추수집기(7일)"에 의해)`, target: {kind: "logIds", id: 9001},
            },
        ]);

        await arca.admin.audit("test", {userType: "managers-only", referenceId: 9001, before: 9001});
        const ids: number[] = [];
        for await (const log of arca.admin.auditPages("test")) ids.push(log.id);
        expect(ids).toEqual([9004, 9003, 9002, 9001]);
        expect(search(m.calls, "/app-webview/b/test/audit")).toEqual([
            "?type=article-delete&preview=1", "?user_type=managers-only&reference_id=9001&before=9001", "", "?before=9001",
        ]);
    });

    test("blocked: 항목 파싱, blockedPages 커서 반복에서 종료", async () => {
        const m = mockFetch((req) => {
            const pre = sso(req);
            if (pre) return pre;
            return {body: req.url.includes("before=") ? blockedPage(blockedIp) : blockedPage(blockedUser + blockedIp)};
        });
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        expect(await arca.admin.blocked("test")).toEqual({
            items: [
                {
                    id: 701, target: "bad", user: {nickname: "bad", uid: 9, badges: []},
                    from: "2026-12-13T15:34:34.000Z", to: "2026-12-20T15:34:34.000Z", reason: "비틱", articleId: 503, manager: helper,
                },
                {
                    id: 702, target: "1.2.***.***/32", user: null,
                    from: "2026-12-01T00:00:00.000Z", to: "2026-12-08T00:00:00.000Z", reason: "도배", articleId: null, manager: bossManager,
                },
            ],
            next: {before: 702},
        });

        // 마지막 페이지는 커서가 갱신되지 않으므로 같은 커서에서 종료
        const ids: number[] = [];
        for await (const b of arca.admin.blockedPages("test")) ids.push(b.id);
        expect(ids).toEqual([701, 702, 702]);
        expect(search(m.calls, "/app-webview/b/test/blocked")).toEqual(["", "", "?before=702"]);
    });

    test("권한 없음(403)은 ArcaApiError", async () => {
        const m = mockFetch(req => sso(req) ?? {status: 403, body: `<p class="pre-wrap">권한이 없습니다.</p>`});
        const arca = new ArcaClient({token: "T", fetch: m.fn});

        const err = await arca.admin.audit("test").catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ArcaApiError);
        if (err instanceof ArcaApiError) {
            expect(err.status).toBe(403);
            expect(err.message).toBe("권한이 없습니다.");
        }
    });

    test("관리 액션: 작성자 차단/해제, 공지, 일괄 관리, 게시글/댓글 삭제", async () => {
        const m = mockFetch(() => ({body: JSON.stringify({id: 77})}));
        const arca = new ArcaClient({token: "T", fetch: m.fn});
        const fields = (i: number) => Object.fromEntries(new URLSearchParams(m.calls[i]!.body));

        const block = await arca.admin.blockUser("b", {commentId: 55}, {until: 86400, description: "도배"});
        await arca.admin.blockUser("b", {articleId: 42});
        await arca.admin.unblockUser("b", 77);
        await arca.admin.setNotice("b", 42, true);
        await arca.admin.batch("b", "blockBest", [1, 2]);
        await arca.admin.batch("b", "block", [3], {block: 3600, description: "사유"});
        await arca.admin.batch("b", "chgCategory", [4], {category: "5"});
        await arca.admin.deleteArticle("b", 42, "pw");
        await arca.admin.deleteComment("b", 42, 55);

        expect(block).toEqual({id: 77});
        expect(m.calls.map(c => `${c.method} ${c.url}`)).toEqual([
            "POST https://arca.live/api/app/channels/b/users/block",
            "POST https://arca.live/api/app/channels/b/users/block",
            "DELETE https://arca.live/api/app/channels/b/users/block/77",
            "PUT https://arca.live/api/app/article/b/42/notice?value=1",
            "POST https://arca.live/api/app/info/batch/b",
            "POST https://arca.live/api/app/info/batch/b",
            "POST https://arca.live/api/app/info/batch/b",
            "PUT https://arca.live/api/app/article/b/42",
            "PUT https://arca.live/api/app/comment/b/42/55",
        ]);
        expect(fields(0)).toEqual({type: "comment", dataId: "55", until: "86400", description: "도배"});
        expect(fields(1)).toEqual({type: "article", dataId: "42"});
        expect(fields(4)).toEqual({articleIds: "1, 2", action: "blockBest"});
        expect(fields(5)).toEqual({articleIds: "3", action: "block", block: "3600", description: "사유"});
        expect(fields(6)).toEqual({articleIds: "4", action: "chgCategory", category: "5"});
        expect(fields(7)).toEqual({password: "pw"});
        expect(fields(8)).toEqual({password: ""});
    });
});
