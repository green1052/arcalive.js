import {form, type FormValue, type Http} from "../internal/http.ts";
import {ArcaApiError} from "../errors.ts";
import {paginateItems} from "../internal/paginate.ts";
import type {
    Article,
    ArticlePostingMetadata,
    ArticlesResponse,
    BatchAction,
    BatchResponse,
    Block,
    ChannelArticlesQuery,
    ChannelResponse,
    Result,
    UploadResponse,
} from "../types.ts";
import {ArticleApi} from "./article.ts";

/** 16자리 소문자 hex 작성 세션 토큰 생성. */
function generatePostToken(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, "0")).join("");
}

/** 사용자 차단 파라미터 (POST /api/app/channels/{slug}/users/block). */
export interface BlockUserParams {
    /** 차단 근거 대상 (`"article"` | `"comment"`). */
    type?: "article" | "comment" | (string & {});
    /** 대상 게시글 또는 댓글 id. */
    dataId?: number;
    /** 차단 기간(초). */
    until?: number;
    /** 차단 사유 메모. */
    description?: string;

    [key: string]: string | number | undefined;
}

/** 채널 배치 작업 파라미터 (POST /api/app/info/batch/{slug}). */
export interface BatchInfoParams {
    /** 대상 게시글 id 목록 (쉼표 구분 문자열 또는 숫자 배열). */
    articleIds: string | number[];
    /** 실행할 배치 액션. */
    action?: BatchAction;
    /** `action="block"` 시 차단 기간(초). */
    block?: number;
    /** `action="block"` 시 차단 사유. */
    description?: string;
    /** `action="chgCategory"` 시 변경할 카테고리 id (빈 문자열이면 일반). */
    category?: string;

    [key: string]: string | number | number[] | undefined;
}

/** 게시글 작성 파라미터 (POST /api/app/article/{slug}). */
export interface PostArticleParams {
    title?: string;
    /** 본문. contentType="html"이면 HTML 문자열, "text"면 플레인 텍스트. */
    content?: string;
    /** 기본 "html". */
    contentType?: string;
    /** 작성 세션 토큰 (16자리 hex). 생략 시 자동 생성 - `uploadImages()`가 반환한 token을 넘기면 같은 세션으로 묶임. */
    token?: string;
    category?: string;
    /** 비회원 닉네임. */
    nickname?: string;
    /** 비회원 게시글 비밀번호. */
    password?: string;
    /** 삭제 방지 동의 (`"on"`). */
    agreePreventDelete?: "on" | string;
    /** 미리보기 숨김 (`"on"`). */
    hidden_preview?: "on" | string;
    /** 스포일러 주의 (`"on"`). */
    spoiler_alert?: "on" | string;
    /** Cloudflare Turnstile 응답 토큰. */
    "cf-turnstile-response"?: string;

    [key: string]: string | undefined;
}

/** {@link ChannelApi.uploadImages} 결과. */
export interface UploadedImages {
    /** 업로드에 쓴 작성 세션 token - `postArticle({token})`으로 넘겨 같은 작성 세션으로 묶을 것. */
    token: string;
    /** 업로드된 이미지 URL (입력 순서). 본문에 `<img src>`로 사용. */
    urls: string[];
}

export class ChannelApi {
    private readonly encodedSlug: string;

    constructor(private http: Http, readonly slug: string) {
        this.encodedSlug = encodeURIComponent(slug);
    }

    /** GET /api/app/info/channel/{slug} */
    info(): Promise<ChannelResponse> {
        return this.http.api.get(`/api/app/info/channel/${this.encodedSlug}`).json<ChannelResponse>();
    }

    /** GET /api/app/list/channel/{slug} */
    articles(query?: ChannelArticlesQuery): Promise<ArticlesResponse> {
        return this.http.api.get(`/api/app/list/channel/${this.encodedSlug}`, {searchParams: query}).json<ArticlesResponse>();
    }

    /** 게시글 목록을 `next` 커서 따라 순회. */
    articlePages(query?: ChannelArticlesQuery): AsyncIterableIterator<Article> {
        return paginateItems<Article>(this.http, `/api/app/list/channel/${this.encodedSlug}`, query, (json) => {
            const data = json as ArticlesResponse;
            return {items: data.articles ?? [], next: data.next ?? undefined};
        });
    }

    /** GET /api/app/list/channel/{slug}/notice */
    notice(): Promise<ArticlesResponse> {
        return this.http.api.get(`/api/app/list/channel/${this.encodedSlug}/notice`).json<ArticlesResponse>();
    }

    /** POST /api/app/subscribe/{slug} */
    subscribe(): Promise<Result> {
        return this.http.api.post(`/api/app/subscribe/${this.encodedSlug}`).json<Result>();
    }

    /** DELETE /api/app/subscribe/{slug} */
    unsubscribe(): Promise<Result> {
        return this.http.api.delete(`/api/app/subscribe/${this.encodedSlug}`).json<Result>();
    }

    /** POST /api/app/channels/{slug}/users/block - 사용자 차단 (form body). */
    blockUser(params: BlockUserParams): Promise<Block> {
        return this.http.api.post(`/api/app/channels/${this.encodedSlug}/users/block`, form(params)).json<Block>();
    }

    /** DELETE /api/app/channels/{slug}/users/block/{blockId} - 차단 해제. */
    unblockUser(blockId: number): Promise<void> {
        return this.http.api.delete(`/api/app/channels/${this.encodedSlug}/users/block/${blockId}`).json<void>();
    }

    /** POST /api/app/info/batch/{slug} - 게시글 배치 작업 (form body). */
    batchInfo(params: BatchInfoParams): Promise<BatchResponse> {
        const body: Record<string, FormValue> = {
            ...params,
            articleIds: Array.isArray(params.articleIds) ? params.articleIds.join(", ") : params.articleIds,
        };
        return this.http.api.post(`/api/app/info/batch/${this.encodedSlug}`, form(body)).json<BatchResponse>();
    }

    /** POST /api/app/article/{slug} - 게시글 작성. */
    postArticle(params: PostArticleParams): Promise<ArticlePostingMetadata> {
        return this.http.api.post(`/api/app/article/${this.encodedSlug}`, form({
            ...params,
            token: params.token || generatePostToken(),
            contentType: params.contentType || "html",
            title: params.title?.replace(/\r?\n/g, ""),
        })).json<ArticlePostingMetadata>();
    }

    /** 글쓰기용 이미지 업로드 - `POST /api/app/upload` (`purpose: "article"`). 반환 토큰을 `postArticle({token})`에 넘길 것. */
    async uploadImages(files: Blob[], token = generatePostToken()): Promise<UploadedImages> {
        const urls: string[] = [];
        for (const file of files) {
            const body = new FormData();
            body.set("token", token);
            body.set("upload", file, file instanceof File ? file.name : "upload");
            body.set("purpose", "article");
            const res = await this.http.api.post("/api/app/upload", {body}).json<UploadResponse>();
            if (!res.url) {
                throw new ArcaApiError(500, {result: false, message: "이미지 업로드 URL을 받지 못함"});
            }
            urls.push(res.url);
        }
        return {token, urls};
    }

    /** 특정 게시글 진입점 */
    article(id: number): ArticleApi {
        return new ArticleApi(this.http, this.slug, id);
    }
}
