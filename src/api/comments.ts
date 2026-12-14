import {form, type Http} from "../internal/http.ts";
import {paginateItems} from "../internal/paginate.ts";
import type {Comment, CommentsListQuery} from "../types.ts";

/** 댓글 작성 파라미터. */
export interface PostCommentParams {
    /** 본문 (contentType 생략 시 "text"). */
    content?: string;
    /** 콘텐츠 타입: "text" | "html" | "emoticon" | "combo_emoticon" | "voicecomment". */
    contentType?: string;
    /** 비회원 닉네임. */
    nickname?: string;
    /** 비밀번호 (비회원 댓글). */
    password?: string;
    /** 대댓글인 경우 부모 댓글 id. */
    parentId?: number;
    /** 아카콘 댓글: 이모티콘 "세트" id (emoticons.list()의 id). */
    emoticonId?: string;
    /** 아카콘 댓글: 세트 내 이모티콘 item id (emoticons.items()의 id) 또는 음성 첨부 idx. */
    attachmentId?: string;
    /** 콤보 아카콘 목록 (`[[setId, itemId], ...]`). */
    combolist?: string;
    /** Cloudflare Turnstile 응답 토큰. */
    "cf-turnstile-response"?: string;

    [key: string]: string | number | undefined;
}

/** 댓글 수정 파라미터 (PATCH /api/app/comment/{slug}/{articleId}/{commentId}). */
export interface EditCommentParams {
    /** 본문. */
    content?: string;
    /** 콘텐츠 타입 (기본 "text"). */
    contentType?: string;
    /** 비밀번호 (비회원 댓글). */
    password?: string;
    /** Cloudflare Turnstile 응답 토큰. */
    "cf-turnstile-response"?: string;

    [key: string]: string | undefined;
}

export class CommentsApi {
    private readonly encodedSlug: string;

    constructor(
        private http: Http,
        readonly slug: string,
        readonly articleId: number
    ) {
        this.encodedSlug = encodeURIComponent(slug);
    }

    /** GET /api/app/list/comment/{slug}/{articleId} */
    list(query?: CommentsListQuery): Promise<Comment[]> {
        return this.http.api.get(`/api/app/list/comment/${this.encodedSlug}/${this.articleId}`, {searchParams: query}).json<Comment[]>();
    }

    /** 댓글 목록을 `since` 커서 따라 순회. */
    commentPages(query?: CommentsListQuery): AsyncIterableIterator<Comment> {
        return paginateItems<Comment>(this.http, `/api/app/list/comment/${this.encodedSlug}/${this.articleId}`, query, (json) => {
            const items = json as Comment[];
            const last = items[items.length - 1];
            return {items, next: last ? {since: String(last.id)} : undefined};
        });
    }

    /** POST /api/app/comment/{slug}/{articleId} - contentType 미지정 시 "text" */
    create(params: PostCommentParams): Promise<Comment> {
        return this.http.api.post(`/api/app/comment/${this.encodedSlug}/${this.articleId}`, form({
            contentType: "text",
            ...params,
        })).json<Comment>();
    }

    /** 아카콘 댓글 작성 - `emoticonId`=세트 id, `attachmentId`=item id. */
    createEmoticon(
        emoticonSetId: number,
        itemId: number,
        opts?: Omit<PostCommentParams, "contentType" | "emoticonId" | "attachmentId">
    ): Promise<Comment> {
        return this.create({
            ...opts,
            contentType: "emoticon",
            emoticonId: String(emoticonSetId),
            attachmentId: String(itemId),
        });
    }

    /** 콤보 아카콘 댓글 작성 - `[emoticonSetId, itemId]` 쌍 배열을 `[[set, item], ...]` 형태로 직렬화. */
    createComboEmoticon(
        items: [emoticonSetId: number, itemId: number][],
        opts?: Omit<PostCommentParams, "contentType" | "combolist">
    ): Promise<Comment> {
        const combolist = `[${items.map(([s, i]) => `[${s}, ${i}]`).join(", ")}]`;
        return this.create({...opts, contentType: "combo_emoticon", combolist});
    }

    /** 음성 댓글 작성 - `misc.upload(file, {token, purpose: "voicecomment"})`의 `idx`를 전달. */
    createVoice(
        attachmentId: number,
        opts?: Omit<PostCommentParams, "contentType" | "content" | "attachmentId">
    ): Promise<Comment> {
        return this.create({
            ...opts,
            contentType: "voicecomment",
            content: "",
            attachmentId: String(attachmentId),
        });
    }

    /** PATCH /api/app/comment/{slug}/{articleId}/{commentId} - 댓글 수정 */
    edit(commentId: number, params: EditCommentParams): Promise<Comment> {
        return this.http.api.patch(`/api/app/comment/${this.encodedSlug}/${this.articleId}/${commentId}`, form({
            contentType: "text",
            ...params,
        })).json<Comment>();
    }

    /** PUT /api/app/comment/{slug}/{articleId}/{commentId} - 댓글 삭제 (form: password, 로그인 계정은 빈 값). */
    delete(commentId: number, password = ""): Promise<void> {
        return this.http.api.put(`/api/app/comment/${this.encodedSlug}/${this.articleId}/${commentId}`, form({password})).json<void>();
    }

    /** PATCH /api/app/disableNotification/{slug}/{articleId}/{commentId} - 댓글 알림 끄기. value: 0|1 */
    disableNotification(commentId: number, value: 0 | 1): Promise<void> {
        return this.http.api.patch(`/api/app/disableNotification/${this.encodedSlug}/${this.articleId}/${commentId}`, form({value})).json<void>();
    }
}
