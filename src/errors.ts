import type {ExceptionResponse} from "./types.ts";

/** API 요청 실패 에러. HTTP 상태 코드와 {@link ExceptionResponse} 응답 본문을 담는다. */
export class ArcaApiError extends Error {
    /** HTTP 상태 코드. */
    readonly status: number;
    /** 파싱된 에러 응답 본문. 본문이 없거나 JSON이 아니면 null. */
    readonly response: ExceptionResponse | null;

    constructor(status: number, response: ExceptionResponse | null) {
        super(response?.message ?? `arca.live API error ${status}`);
        this.name = "ArcaApiError";
        this.status = status;
        this.response = response;
    }
}
