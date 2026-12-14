import ky, {isHTTPError, type KyInstance} from "ky";
import {ArcaApiError} from "../errors.ts";
import type {ExceptionResponse} from "../types.ts";

export const DEFAULT_BASE_URL = "https://arca.live";
export const DEFAULT_USER_AGENT = "net.umanle.arca.android/0.9.32768";
/** 웹 폼 요청용 모바일 브라우저 UA. */
export const WEB_UA = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Mobile Safari/537.36";

/** 폼 필드값. undefined/null은 스킵, 배열은 동일 필드명으로 반복 인코딩. */
export type FormValue = string | number | (string | number)[] | undefined | null;

export interface HttpOptions {
    baseUrl?: string;
    userAgent?: string;
    /** null이면 Authorization 헤더 생략. */
    token?: string | null;
    /** X-Device-Token 헤더. 생략 시 무작위 UUID. */
    deviceToken?: string;
    /** ms. 생략 시 10초, false면 무제한. */
    timeout?: number | false;
    /** Bun 전용 HTTP/HTTPS 프록시 URL. Node에서는 무시됨. */
    proxy?: string;
    /** Node.js 전용 undici dispatcher. Bun에서는 무시됨. */
    dispatcher?: RequestInit["dispatcher"];
    /** Node에서 웹 폼(신고)을 쓰려면 지정할 것. */
    fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

/** 폼 객체 직렬화 - undefined/null 스킵, 배열은 동일 필드명으로 반복 인코딩. */
export function formBody(form: Record<string, FormValue>): URLSearchParams {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(form)) {
        if (v === undefined || v === null) continue;
        if (Array.isArray(v)) for (const item of v) body.append(k, String(item));
        else body.set(k, String(v));
    }
    return body;
}

/** x-www-form-urlencoded 요청 옵션 - Content-Type은 charset 없이 명시. */
export function form(data: Record<string, FormValue>, headers?: Record<string, string>) {
    return {body: formBody(data), headers: {...headers, "Content-Type": "application/x-www-form-urlencoded"}};
}

/** 에러 본문 -> ExceptionResponse. Content-Type이 JSON이 아니어도 파싱 시도. */
function toException(data: unknown): ExceptionResponse | null {
    if (typeof data === "string") {
        try {
            data = JSON.parse(data);
        } catch {
            return null;
        }
    }
    return data && typeof data === "object" ? data as ExceptionResponse : null;
}

/** 모든 API subobject가 공유하는 인증 상태 + ky 인스턴스. */
export class Http {
    token: string | null;
    deviceToken: string;
    /** JSON/폼 API. 인증 헤더 주입, !ok면 ArcaApiError, 빈 본문 .json()은 undefined. */
    readonly api: KyInstance;
    /** HTML 페이지 요청용. 인증 헤더 없음, 상태 코드 무관 Response 반환. */
    readonly web: KyInstance;

    constructor(opts: HttpOptions = {}) {
        this.token = opts.token ?? null;
        this.deviceToken = opts.deviceToken ?? crypto.randomUUID();

        const {proxy, fetch: baseFetch = fetch} = opts;
        const isBun = typeof process.versions.bun === "string";
        const base = ky.create({
            prefix: opts.baseUrl ?? DEFAULT_BASE_URL,
            retry: 0,
            timeout: opts.timeout,
            fetch: proxy && isBun
                ? (input: string | URL | Request, init?: RequestInit) => baseFetch(input, {...init, proxy} as RequestInit)
                : opts.fetch,
            dispatcher: opts.dispatcher,
            hooks: {
                beforeRequest: isBun ? [({request}) => {
                    request.headers.set("Host", new URL(request.url).host);
                }] : [],
                afterResponse: [({response}) => {
                    const dt = response.headers.get("X-Device-Token");
                    if (dt) this.deviceToken = dt;
                }],
            },
        });

        this.api = base.extend({
            headers: {"User-Agent": opts.userAgent ?? DEFAULT_USER_AGENT},
            parseJson: text => text === "" ? undefined : JSON.parse(text),
            hooks: {
                beforeRequest: [({request}) => {
                    request.headers.set("X-Device-Token", this.deviceToken);
                    if (this.token) request.headers.set("Authorization", `Bearer ${this.token}`);
                }],
                beforeError: [({error}) =>
                    isHTTPError(error) ? new ArcaApiError(error.response.status, toException(error.data)) : error],
            },
        });

        this.web = base.extend({
            headers: {
                "User-Agent": WEB_UA,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "ko-KR,ko;q=0.9",
            },
            throwHttpErrors: false,
        });
    }
}
