import {form, type Http} from "../internal/http.ts";
import type {NewsBundle, NoticeResponse, TextAdResponse, UploadResponse, Version, VoteResponse} from "../types.ts";

/** 투표 생성 파라미터. */
export interface CreateVoteParams {
    /** 투표 제목. */
    title: string;
    /** 투표 항목. */
    items: string[];
    /** 복수 선택 허용 수. */
    multiSelectLimit?: number;
    /** 투표 권한 - 0: 전체, 1: 회원만. */
    votePermission?: number;
    expireDay?: number;
    expireHour?: number;
    expireMin?: number;
}

/** 업로드 파라미터. */
export interface UploadParams {
    /** 업로드 토큰 (게시글은 16자리 hex, 음성 댓글은 채널/세션 토큰). */
    token: string;
    /** 용도 - `"article"` (게시글 이미지/미디어), `"voicecomment"` (음성 댓글). */
    purpose: "article" | "voicecomment" | (string & {});
    /** 파일명. 생략 시 File.name 또는 "upload". */
    filename?: string;
}

export class MiscApi {
    constructor(private http: Http) {}

    /** GET /api/v2/version - 최신 앱 버전. */
    version(): Promise<Version> {
        return this.http.api.get("/api/v2/version").json<Version>();
    }

    /** GET /api/notice - 서비스 공지. */
    notice(): Promise<NoticeResponse> {
        return this.http.api.get("/api/notice").json<NoticeResponse>();
    }

    /** GET /api/bywiki.json - 뉴스. */
    news(): Promise<NewsBundle> {
        return this.http.api.get("/api/bywiki.json").json<NewsBundle>();
    }

    /** GET /api/textad - 유저 광고 조회. */
    textAd(adTags?: number): Promise<TextAdResponse> {
        return this.http.api.get("/api/textad", {searchParams: {t: adTags}}).json<TextAdResponse>();
    }

    /** POST /app/api/create_vote - 투표 생성. 항목은 vote_items 필드로 반복 인코딩. */
    createVote(params: CreateVoteParams): Promise<VoteResponse> {
        return this.http.api.post("/app/api/create_vote", form({
            voteTitle: params.title,
            vote_items: params.items,
            multiSelectLimit: params.multiSelectLimit,
            votePermission: params.votePermission,
            expire_day: params.expireDay,
            expire_hour: params.expireHour,
            expire_min: params.expireMin,
        })).json<VoteResponse>();
    }

    /** POST multipart /api/app/upload - 파일 업로드. 파일 part명 "upload". */
    upload(file: Blob, params: UploadParams): Promise<UploadResponse> {
        const body = new FormData();
        body.set("token", params.token);
        body.set("upload", file, params.filename ?? (file instanceof File ? file.name : "upload"));
        body.set("purpose", params.purpose);
        return this.http.api.post("/api/app/upload", {body}).json<UploadResponse>();
    }
}
