import {form, type FormValue, type Http} from "./http.ts";
import {ArcaApiError} from "../errors.ts";
import type {TokenBundle} from "../types.ts";

/** 쿠키 문자열 병합. 같은 이름이면 나중 값이 우선. */
export function mergeCookies(...parts: string[]): string {
    const jar = new Map<string, string>();
    for (const part of parts) {
        for (const c of part.split(";")) {
            const t = c.trim();
            if (!t) continue;
            const eq = t.indexOf("=");
            if (eq > 0) jar.set(t.slice(0, eq), t.slice(eq + 1));
        }
    }
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

const PRE_WRAP_RE = /<p class="pre-wrap">([^<]+)<\/p>/;
const H4_RE = /<h4[^>]*>([^<]+)<\/h4>/;
const HIDDEN_INPUT_RE = /<input[^>]+type="hidden"[^>]*>/g;
const NAME_RE = /name="([^"]+)"/;
const VALUE_RE = /value="([^"]*)"/;

/** 에러/안내 페이지 본문에서 사용자 메시지 추출. */
export function extractMessage(html: string): string | undefined {
    return html.match(PRE_WRAP_RE)?.[1]?.trim() ?? html.match(H4_RE)?.[1]?.trim();
}

/** HTML의 hidden input을 name -> value로 파싱 (value가 name 앞에 오는 속성 순서도 처리). */
export function parseHiddenInputs(html: string): Record<string, string> {
    const hidden: Record<string, string> = {};
    for (const m of html.matchAll(HIDDEN_INPUT_RE)) {
        const name = m[0].match(NAME_RE)?.[1];
        if (name) hidden[name] = m[0].match(VALUE_RE)?.[1] ?? "";
    }
    return hidden;
}

export interface WebPage {
    status: number;
    html: string;
    /** 이후 POST에 사용할 세션 쿠키. */
    cookie: string;
}

const CF_MARK = "Just a moment";

/** Http별 SSO 세션 쿠키 캐시. 발급 당시 토큰과 다르면 재발급. */
const sessionCache = new WeakMap<Http, {token: string | null; cookie: string}>();

/** 응답 Set-Cookie를 `name=value; ...` 쿠키 문자열로. */
function responseCookies(res: Response): string {
    return (res.headers.getSetCookie?.() ?? []).map(c => c.split(";")[0]).join("; ");
}

/** 쿠키로 페이지 GET. CF 챌린지면 throw. */
async function fetchPage(http: Http, path: string, cookie: string): Promise<WebPage> {
    const pageRes = await http.web.get(path, {headers: cookie ? {Cookie: cookie} : undefined});
    const html = await pageRes.text();
    if (html.includes(CF_MARK)) throw new Error("Cloudflare 챌린지 차단");
    return {status: pageRes.status, html, cookie: mergeCookies(cookie, responseCookies(pageRes))};
}

/**
 * SSO 인증된 페이지 GET. 캐시된 세션이 만료됐으면 재발급. 실패 시 ArcaApiError (403=권한 없음).
 * requireCsrf=false면 `_csrf`가 없는 페이지(읽기 전용 목록)도 허용.
 */
export async function fetchWithSso(http: Http, path: string, opts: {requireCsrf?: boolean} = {}): Promise<WebPage> {
    const valid = (page: WebPage) => page.status === 200 && (opts.requireCsrf === false || page.html.includes("_csrf"));
    const cached = sessionCache.get(http);
    sessionCache.delete(http);
    const token = http.token;
    if (cached?.token === token) {
        const page = await fetchPage(http, path, cached.cookie);
        if (valid(page)) {
            sessionCache.set(http, {token, cookie: page.cookie});
            return page;
        }
    }

    const sso = await http.api.get("/api/app/sso-token").json<TokenBundle>();
    const ssoRes = await http.web.get("/sso", {searchParams: {goto: path, token: sso.token}, redirect: "manual"});
    const page = await fetchPage(http, path, responseCookies(ssoRes));
    if (!valid(page)) {
        throw new ArcaApiError(page.status, {result: false, message: extractMessage(page.html) ?? "SSO 세션 무효 (폼 없음)"});
    }
    sessionCache.set(http, {token, cookie: page.cookie});
    return page;
}

/** 세션 쿠키로 웹 폼 POST. 리다이렉트는 따라가지 않음. */
export function postWebForm(http: Http, path: string, cookie: string, data: Record<string, FormValue>): Promise<Response> {
    return http.web.post(path, {...form(data, {Cookie: cookie}), redirect: "manual"});
}
