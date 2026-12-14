import {HTMLElement, parse} from "node-html-parser";
import type {Http} from "../internal/http.ts";
import {ArcaApiError} from "../errors.ts";
import {extractMessage, fetchWithSso, parseHiddenInputs, postWebForm} from "../internal/webform.ts";
import type {BatchAction, BatchResponse, Block} from "../types.ts";
import {ChannelApi} from "./channel.ts";

type Scope = HTMLElement | null | undefined;

/** 관리자 페이지의 user-info 블록 파싱 결과. */
export interface UserInfo {
    nickname: string;
    /** 계정 uid. */
    uid?: number;
    /** 유동닉 IP 표기 (예: "14.7"). */
    ip?: string;
    /** 소유한 아이콘 class (예: "user-fixed" 고정닉, "user-manager" 매니저, "user-assistants" 부매니저). */
    badges: string[];
}

/** 채널 신고 목록 행. */
export interface ChannelReport {
    /** 신고 코드 (18자리 hex). */
    id: string;
    /** 최초 신고 시각. */
    date: string;
    type: "article" | "comment";
    articleId: number;
    /** 댓글 신고인 경우. */
    commentId?: number;
    /** 신고 대상 작성자. */
    author: UserInfo | null;
    reporter: UserInfo | null;
    /** 처리 상태 표기 (예: "완"). */
    status: string;
    /** 처리한 관리자. */
    handler: UserInfo | null;
}

/** 신고 목록 쿼리. */
export interface ReportListQuery {
    /** 카테고리 코드 (reports() 결과의 categories[].code). */
    category?: string;
    /** true=완료 목록, false=대기 목록, 생략=전체. */
    processed?: boolean;
    /** 페이지 크기/건너뛸 개수 (`l`, `o`). */
    limit?: number;
    offset?: number;
}

/** 신고 처리 액션. 계정 권한에 따라 제공되는 목록이 다름. */
export interface ReportAction {
    code: string;
    title: string;
    /** 게시글/댓글 삭제 여부. */
    deletes: boolean;
    /** 채널 차단 시간 (시간 단위). 차단 없으면 null. */
    blockHours: number | null;
    /** 전체 차단 시간 (시간 단위). 없으면 null. */
    globalBlockHours: number | null;
}

/** 신고 상세. */
export type ChannelReportDetail = Omit<ChannelReport, "reporter"> & {
    /** 총 신고된 횟수. */
    count: number;
    reasons: {reporter: UserInfo | null; category: string; description: string}[];
    /** 조치 결과 답변. */
    result: string | null;
    /** 이 계정이 실행할 수 있는 처리 액션. */
    actions: ReportAction[];
}

/** 채널 관리 기록 쿼리. */
export interface AuditQuery {
    /** "article-write-byapi" | "article-edit" | "article-delete" | "comment-edit" | "comment-delete" | "board-acl-add"(차단) | "board-acl-delete"(차단 해제) | "manager-change". */
    type?: string;
    /** "ip-only"(유동만) | "managers-only"(매니저/부매니저만). referenceId와 함께 쓰면 서버가 500을 돌려줌. */
    userType?: "ip-only" | "managers-only";
    /** 참조 audit 로그 id. */
    referenceId?: number;
    /** 미리보기 표시. */
    preview?: boolean;
    /** 이전 페이지 커서 (직전 페이지의 마지막 로그 id). */
    before?: number;
}

/** 일괄 처리 폼에 포함되는 대상 종류. */
export type AuditTargetKind = "articleIds" | "commentIds" | "logIds";

/** 채널 관리 기록 항목. */
export interface AuditLog {
    id: number;
    date: string;
    /** 실행자. 유동이면 ip 표기만 담은 객체. 서버가 표기하지 않으면 null. */
    actor: UserInfo | null;
    /** 액션 설명 (예: "게시물 삭제 (게시물 185353575)"). */
    action: string;
    /** 액션 대상 게시글/댓글. */
    articleId?: number;
    commentId?: number;
    /** 일괄 처리 폼에 포함되는 대상 (체크박스). */
    target?: {kind: AuditTargetKind; id: number};
}

/** 차단 목록 쿼리. */
export interface BlockedQuery {
    /** 이전 페이지 커서 (직전 페이지의 마지막 차단 id). */
    before?: number;
}

/** 채널 차단 목록 항목. */
export interface BlockedItem {
    id: number;
    /** 대상 표시 텍스트 (닉네임 또는 IP/CIDR). */
    target: string;
    /** 대상이 계정/고정닉인 경우의 상세. IP 차단이면 null. */
    user: UserInfo | null;
    /** 차단 시작/종료 시각. */
    from: string;
    to: string;
    /** 차단 사유. */
    reason: string;
    /** 사유에 연결된 게시글. */
    articleId: number | null;
    /** 차단한 관리자. */
    manager: UserInfo | null;
}

const BASE = "https://arca.live";

/** 텍스트 정규화 - 공백/줄바꿈을 하나의 공백으로. */
const flat = (s: string | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();

/** 영역 안 첫 게시글 링크 (`/b/{slug}/{articleId}[/{commentId}]`)의 id들. 없으면 articleId는 0. */
function articleIds(scope: Scope): {articleId: number; commentId?: number} {
    for (const a of scope?.querySelectorAll("a") ?? []) {
        const m = a.getAttribute("href")?.match(/\/b\/[^/]+\/(\d+)(?:\/(\d+))?/);
        if (m) return {articleId: Number(m[1]), ...(m[2] ? {commentId: Number(m[2])} : {})};
    }
    return {articleId: 0};
}

/** 영역 안 첫 `user-info` 블록 파싱. 없으면 null. */
function userInfo(scope: Scope): UserInfo | null {
    const info = scope?.querySelector("span.user-info");
    if (!info) return null;
    const [, nickname, uid, ip] = (info.querySelector("[data-filter]")?.getAttribute("data-filter") ?? "").match(/^([^#,]+)(?:#(\d+))?(?:, (.+))?$/) ?? [];
    return {
        nickname: flat(nickname) || flat(info.textContent),
        badges: info.querySelectorAll("span.user-icon").flatMap(icon => (icon.getAttribute("class") ?? "").split(/\s+/).filter(c => c.startsWith("user-") && c !== "user-icon")),
        ...(uid ? {uid: Number(uid)} : {}),
        ...(ip ? {ip} : {}),
    };
}

/** user-info 블록이 아닌 평문 표기 (유동 IP/CIDR). 비어 있으면 null. */
function plainUser(scope: Scope): UserInfo | null {
    const text = flat(scope?.textContent);
    return text ? {nickname: text, ip: text, badges: []} : null;
}

/** 인라인 스크립트의 `var actions = [...]` (한 줄 JSON) 파싱. 없거나 깨졌으면 빈 배열. */
function actionMeta(html: string): ActionMeta[] {
    try {
        return JSON.parse(html.match(/var actions = (\[.*\])/)?.[1] ?? "[]") as ActionMeta[];
    } catch {
        return [];
    }
}

interface ActionMeta {
    code: string;
    is_should_be_delete: boolean;
    block_duration: number | null;
    is_should_be_global_block: boolean;
    global_block_duration: number | null;
}

/** path에 쿼리 추가 (undefined/빈 값은 생략). */
function withQuery(path: string, query: Record<string, string | number | boolean | undefined>): string {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== "") qs.set(k, String(v));
    }
    const s = qs.toString();
    return s ? `${path}?${s}` : path;
}

/** href의 쿼리 파라미터. */
function params(href: string | undefined): URLSearchParams {
    return new URL(href ?? "", BASE).searchParams;
}

/** 다음 커서를 따라 순회. 빈 페이지이거나 커서가 더 없으면 종료. */
async function* crawl<T, Q>(query: Q, load: (query: Q) => Promise<{items: T[]; next: Q | null}>): AsyncGenerator<T> {
    let q = query;
    for (;;) {
        const {items, next} = await load(q);
        yield* items;
        if (!next || items.length === 0 || JSON.stringify(next) === JSON.stringify(q)) return;
        q = next;
    }
}

/** 채널 관리자 전용 - 관리 페이지 (/app-webview)와 관리 액션. 관리 권한이 없으면 ArcaApiError (403). */
export class AdminApi {
    constructor(private http: Http) {}

    /** GET /app-webview/reports/b/{slug} - 채널 신고 목록. next는 이전 내역 쿼리. */
    async reports(
        slug: string,
        query: ReportListQuery = {}
    ): Promise<{items: ChannelReport[]; categories: {code: string; label: string}[]; next: ReportListQuery | null}> {
        const {html} = await fetchWithSso(this.http, withQuery(`/app-webview/reports/b/${encodeURIComponent(slug)}`, {
            category: query.category,
            p: query.processed,
            l: query.limit,
            o: query.offset,
        }), {requireCsrf: false});
        const root = parse(html);
        const more = params(root.querySelector('a[title="이전 내역 조회"]')?.getAttribute("href"));
        return {
            items: root.querySelectorAll("table.table tbody tr").map((tr) => {
                const td = tr.querySelectorAll("td");
                const target = articleIds(td[1]);
                return {
                    id: td[6]?.querySelector("a")?.getAttribute("href")?.split("/").pop() ?? "",
                    date: td[0]?.querySelector("time")?.getAttribute("datetime") ?? "",
                    type: target.commentId ? "comment" as const : "article" as const,
                    ...target,
                    author: userInfo(td[2]),
                    reporter: userInfo(td[3]),
                    status: flat(td[4]?.textContent),
                    handler: userInfo(td[5]),
                };
            }),
            categories: root.querySelectorAll("#nav-tab a[href*=category]").map(a => ({
                code: params(a.getAttribute("href")).get("category") ?? "",
                label: flat(a.textContent),
            })),
            next: more.has("o") ? {...query, limit: Number(more.get("l")), offset: Number(more.get("o"))} : null,
        };
    }

    /** 신고 목록을 이전 내역 방향으로 순회. */
    reportPages(slug: string, query: ReportListQuery = {}): AsyncGenerator<ChannelReport> {
        return crawl(query, q => this.reports(slug, q));
    }

    /** GET /app-webview/reports/b/{slug}/{reportId} - 신고 상세 (실행 가능한 처리 액션 포함). */
    async report(slug: string, reportId: string): Promise<ChannelReportDetail> {
        const {html} = await fetchWithSso(this.http, `/app-webview/reports/b/${encodeURIComponent(slug)}/${encodeURIComponent(reportId)}`);
        const root = parse(html);
        const rows = root.querySelector("table.table")?.querySelectorAll("tr") ?? [];
        const cell = (label: string) => rows.find(tr => tr.querySelector("th")?.textContent.trim() === label)?.querySelector("td");
        const meta = new Map(actionMeta(html).map(a => [a.code, a] as const));
        return {
            id: reportId,
            date: cell("최초 신고 시각")?.querySelector("time")?.getAttribute("datetime") ?? "",
            type: flat(cell("신고 유형")?.textContent).toLowerCase() === "comment" ? "comment" : "article",
            ...articleIds(cell("대상")),
            author: userInfo(cell("작성자명")),
            count: Number(cell("총 신고된 횟수")?.textContent.match(/\d+/)?.[0] ?? 0),
            reasons: rows.filter(tr => !tr.querySelector("th") && !tr.querySelector("button")).map((tr) => {
                // 사유 행: `{신고자} | <span>[카테고리] |</span> <span>본문</span>`
                const plain = (tr.querySelector("td")?.childNodes ?? [])
                    .filter((n): n is HTMLElement => n instanceof HTMLElement && n.tagName === "SPAN" && !n.hasAttribute("class"))
                    .map(n => flat(n.textContent));
                return {reporter: userInfo(tr), category: plain[0]?.match(/\[([^\]]+)\]/)?.[1] ?? "", description: plain[1] ?? ""};
            }),
            status: flat(cell("처리 상태")?.textContent),
            handler: userInfo(cell("처리자")),
            result: flat(cell("조치 결과 답변")?.textContent) || null,
            actions: root.querySelectorAll("button.btn-action").map((btn) => {
                const a = meta.get(btn.getAttribute("value") ?? "");
                return {
                    code: btn.getAttribute("value") ?? "",
                    title: flat(btn.textContent),
                    deletes: a?.is_should_be_delete ?? false,
                    blockHours: a?.block_duration ?? null,
                    globalBlockHours: a?.is_should_be_global_block ? a.global_block_duration : null,
                };
            }),
        };
    }

    /** 신고 처리 - POST /app-webview/reports/process/{reportId}. action은 report()의 actions 항목 또는 code. */
    async processReport(
        slug: string,
        reportId: string,
        action: string | ReportAction,
        opts: {blockDescription?: string; notify?: boolean} = {}
    ): Promise<void> {
        const page = await fetchWithSso(this.http, `/app-webview/reports/b/${encodeURIComponent(slug)}/${encodeURIComponent(reportId)}`);
        const res = await postWebForm(this.http, `/app-webview/reports/process/${encodeURIComponent(reportId)}`, page.cookie, {
            _csrf: parseHiddenInputs(page.html)["_csrf"] ?? "",
            token: "",
            process_action_code: typeof action === "string" ? action : action.code,
            block_description: opts.blockDescription ?? "",
            result_notification: opts.notify ? "on" : undefined,
        });
        if (!(res.status >= 200 && res.status < 400)) {
            throw new ArcaApiError(res.status, {result: false, message: extractMessage(await res.text().catch(() => ""))});
        }
    }

    /** GET /app-webview/b/{slug}/audit - 채널 관리 기록 (100건/페이지). next는 이전 기록 커서. */
    async audit(slug: string, query: AuditQuery = {}): Promise<{items: AuditLog[]; next: AuditQuery | null}> {
        const {html} = await fetchWithSso(this.http, withQuery(`/app-webview/b/${encodeURIComponent(slug)}/audit`, {
            type: query.type,
            user_type: query.userType,
            reference_id: query.referenceId,
            preview: query.preview ? 1 : undefined,
            before: query.before,
        }));
        const root = parse(html);
        const before = params(root.querySelector("ul.board-audit-list")?.nextElementSibling?.getAttribute("href")).get("before");
        return {
            items: root.querySelectorAll("li[id^=audit-]").map((li) => {
                const check = li.querySelector("input[type=checkbox]");
                const name = check?.getAttribute("name");
                const link = articleIds(li.querySelector("i"));
                const actor = li.querySelector("time")?.nextElementSibling;
                const item: AuditLog = {
                    id: Number(li.id.slice("audit-".length)),
                    date: li.querySelector("time")?.getAttribute("datetime") ?? "",
                    actor: userInfo(actor) ?? plainUser(actor),
                    action: flat(li.querySelector("i")?.textContent),
                    ...(link.articleId ? link : {}),
                };
                if (name) item.target = {kind: name as AuditTargetKind, id: Number(check?.getAttribute("value"))};
                return item;
            }),
            next: before === null ? null : {...query, before: Number(before)},
        };
    }

    /** 관리 기록을 이전 기록 방향으로 순회. */
    auditPages(slug: string, query: AuditQuery = {}): AsyncGenerator<AuditLog> {
        return crawl(query, q => this.audit(slug, q));
    }

    /** GET /app-webview/b/{slug}/blocked - 채널 차단 목록. 해제는 channel(slug).unblockUser(id). */
    async blocked(slug: string, query: BlockedQuery = {}): Promise<{items: BlockedItem[]; next: BlockedQuery | null}> {
        const {html} = await fetchWithSso(this.http, withQuery(`/app-webview/b/${encodeURIComponent(slug)}/blocked`, {before: query.before}));
        const root = parse(html);
        const before = params(root.querySelector(".channel-blocked-list")?.parentNode?.nextElementSibling?.getAttribute("href")).get("before");
        return {
            items: root.querySelectorAll(".blocked-item").map((item) => {
                const header = item.querySelector("header");
                const times = header?.querySelectorAll("time").map(t => t.getAttribute("datetime") ?? "") ?? [];
                const main = item.querySelector("main");
                return {
                    id: Number(item.id.slice("blocked-".length)),
                    target: flat(header?.querySelector(".target")?.textContent),
                    user: userInfo(header),
                    from: times[0] ?? "",
                    to: times[2] ?? "",
                    reason: flat(main?.textContent),
                    articleId: articleIds(main).articleId || null,
                    manager: userInfo(item.querySelector("footer")),
                };
            }),
            next: before === null ? null : {...query, before: Number(before)},
        };
    }

    /** 차단 목록을 이전 차단 방향으로 순회. */
    blockedPages(slug: string, query: BlockedQuery = {}): AsyncGenerator<BlockedItem> {
        return crawl(query, q => this.blocked(slug, q));
    }

    /** 게시글/댓글 작성자 차단 - `POST /api/app/channels/{slug}/users/block`. until은 차단 기간(초). */
    blockUser(slug: string, target: {articleId: number} | {commentId: number}, opts: {until?: number; description?: string} = {}): Promise<Block> {
        return this.channel(slug).blockUser(
            "articleId" in target ? {type: "article", dataId: target.articleId, ...opts} : {type: "comment", dataId: target.commentId, ...opts}
        );
    }

    /** 차단 해제 - `DELETE /api/app/channels/{slug}/users/block/{blockId}`. blockId는 blocked() 결과의 id. */
    unblockUser(slug: string, blockId: number): Promise<void> {
        return this.channel(slug).unblockUser(blockId);
    }

    /** 공지 등록/해제 - `PUT /api/app/article/{slug}/{articleId}/notice`. */
    setNotice(slug: string, articleId: number, on: boolean): Promise<void> {
        return this.channel(slug).article(articleId).setNotice(on);
    }

    /** 게시글 일괄 관리 - `POST /api/app/info/batch/{slug}`.
     * action: "delete" | "block" | "chgCategory" | "blockBest"(개념글 제외) | "unblockBest"(제외 해제) | "setLive" | "removeLive" | "resetRatingIp" | "resetDeRatingIp". */
    batch(slug: string, action: BatchAction, articleIds: number[], opts: {block?: number; description?: string; category?: string} = {}): Promise<BatchResponse> {
        return this.channel(slug).batchInfo({articleIds, action, ...opts});
    }

    /** 게시글 삭제 - `PUT /api/app/article/{slug}/{articleId}`. 비회원 게시글은 password 필요. */
    deleteArticle(slug: string, articleId: number, password = ""): Promise<void> {
        return this.channel(slug).article(articleId).deleteArticle(password);
    }

    /** 댓글 삭제 - `PUT /api/app/comment/{slug}/{articleId}/{commentId}`. 비회원 댓글은 password 필요. */
    deleteComment(slug: string, articleId: number, commentId: number, password = ""): Promise<void> {
        return this.channel(slug).article(articleId).comments().delete(commentId, password);
    }

    private channel(slug: string): ChannelApi {
        return new ChannelApi(this.http, slug);
    }
}
