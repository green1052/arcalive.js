import {form, type Http} from "../internal/http.ts";
import type {Article, Rating} from "../types.ts";
import {CommentsApi} from "./comments.ts";

/** 게시글 수정 파라미터 (PATCH /api/app/article/{slug}/{articleId}). */
export interface EditArticleParams {
    /** 게시글 token (view() 응답의 token). */
    token?: string;
    title?: string;
    /** 본문. contentType="html"이면 HTML 문자열. */
    content?: string;
    /** 기본 "html". */
    contentType?: string;
    category?: string;
    /** 비회원 게시글 비밀번호. */
    password?: string;
    /** 삭제 방지 동의 (`"on"`). */
    agreePreventDelete?: "on" | string;
    /** 미리보기 숨김 (`"on"`). */
    hidden_preview?: "on" | string;
    /** 스포일러 주의 (`"on"`). */
    spoiler_alert?: "on" | string;

    [key: string]: string | number | undefined;
}

export class ArticleApi {
    private readonly encodedSlug: string;

    constructor(
        private http: Http,
        readonly slug: string,
        readonly id: number
    ) {
        this.encodedSlug = encodeURIComponent(slug);
    }

    private get path(): string {
        return `/api/app/article/${this.encodedSlug}/${this.id}`;
    }

    /** GET /api/app/view/article/{slug}/{articleId} */
    view(opts?: { viewCount?: boolean; mainImage?: boolean }): Promise<Article> {
        return this.http.api.get(`/api/app/view/article/${this.encodedSlug}/${this.id}`, {searchParams: opts}).json<Article>();
    }

    /** POST /api/app/article/{slug}/{articleId}/scrap */
    scrap(): Promise<void> {
        return this.http.api.post(`${this.path}/scrap`).json<void>();
    }

    /** DELETE /api/app/article/{slug}/{articleId}/scrap */
    unscrap(): Promise<void> {
        return this.http.api.delete(`${this.path}/scrap`).json<void>();
    }

    /** PATCH /api/app/rate/{slug}/{articleId} - value: 1(추천) | -1(비추천). Cloudflare Turnstile 토큰 필요. */
    rate(value: 1 | -1, turnstileResponse?: string): Promise<Rating> {
        return this.http.api.patch(`/api/app/rate/${this.encodedSlug}/${this.id}`, form({
            value,
            "cf-turnstile-response": turnstileResponse || undefined,
        })).json<Rating>();
    }

    /** PUT /api/app/article/{slug}/{articleId}/notice - 공지 등록/해제 (관리자). value는 켤 때 1, 끌 때 -1. */
    setNotice(on: boolean): Promise<void> {
        return this.http.api.put(`${this.path}/notice`, {searchParams: {value: on ? 1 : -1}}).json<void>();
    }

    /** PUT /api/app/article/{slug}/{articleId}/setHeadline - 헤드라인 등록/해제 (관리자). */
    setHeadline(on: boolean): Promise<void> {
        return this.http.api.put(`${this.path}/setHeadline`, {searchParams: {value: on ? 1 : -1}}).json<void>();
    }

    /** PUT /api/app/article/{slug}/{articleId}/setLive - 라이브 등록/해제 (관리자). */
    setLive(on: boolean): Promise<void> {
        return this.http.api.put(`${this.path}/setLive`, {searchParams: {value: on ? 1 : -1}}).json<void>();
    }

    /** PUT /api/app/article/{slug}/{articleId}/resetRating - 추천(1)/비추천(-1) 초기화 (관리자). */
    resetRating(value: 1 | -1): Promise<void> {
        return this.http.api.put(`${this.path}/resetRating`, {searchParams: {value}}).json<void>();
    }

    /** PATCH /api/app/disableNotification/{slug}/{articleId} - 게시글 알림 끄기. value: 0|1 */
    disableNotification(value: 0 | 1): Promise<void> {
        return this.http.api.patch(`/api/app/disableNotification/${this.encodedSlug}/${this.id}`, form({value})).json<void>();
    }

    /** PATCH /api/app/article/{slug}/{articleId} - 게시글 수정 (form body). */
    editArticle(params: EditArticleParams): Promise<void> {
        return this.http.api.patch(this.path, form({
            contentType: "html",
            ...params,
            title: params.title?.replace(/\r?\n/g, ""),
        })).json<void>();
    }

    /** PUT /api/app/article/{slug}/{articleId} - 게시글 삭제 (form: password, 로그인 계정은 빈 값). */
    deleteArticle(password = ""): Promise<void> {
        return this.http.api.put(this.path, form({password})).json<void>();
    }

    /** 댓글 진입점 */
    comments(): CommentsApi {
        return new CommentsApi(this.http, this.slug, this.id);
    }
}
