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
