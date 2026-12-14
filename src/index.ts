import {Http, type HttpOptions} from "./internal/http.ts";
import {AuthApi} from "./api/auth.ts";
import {ChannelsApi} from "./api/channels.ts";
import {ChannelApi} from "./api/channel.ts";
import {NotificationsApi} from "./api/notifications.ts";
import {MiscApi} from "./api/misc.ts";
import {EmoticonsApi} from "./api/emoticons.ts";
import {UsersApi} from "./api/users.ts";
import {ReportsApi} from "./api/reports.ts";
import {AdminApi} from "./api/admin.ts";

/** arca.live 비공식 API 클라이언트. */
export class ArcaClient {
    readonly http: Http;
    readonly auth: AuthApi;
    readonly channels: ChannelsApi;
    readonly notifications: NotificationsApi;
    readonly misc: MiscApi;
    readonly emoticons: EmoticonsApi;
    readonly users: UsersApi;
    readonly reports: ReportsApi;
    /** 채널 관리자 전용 (신고/관리 기록/차단 목록, 차단/공지/일괄 관리/삭제). */
    readonly admin: AdminApi;

    constructor(opts: HttpOptions = {}) {
        this.http = new Http(opts);
        this.auth = new AuthApi(this.http);
        this.channels = new ChannelsApi(this.http);
        this.notifications = new NotificationsApi(this.http);
        this.misc = new MiscApi(this.http);
        this.emoticons = new EmoticonsApi(this.http);
        this.users = new UsersApi(this.http);
        this.reports = new ReportsApi(this.http);
        this.admin = new AdminApi(this.http);
    }

    get token(): string | null {
        return this.http.token;
    }

    set token(v: string | null) {
        this.http.token = v;
    }

    get deviceToken(): string {
        return this.http.deviceToken;
    }

    set deviceToken(v: string) {
        this.http.deviceToken = v;
    }

    /** 특정 채널 진입 - arca.channel("b") */
    channel(slug: string): ChannelApi {
        return this.channels.channel(slug);
    }
}

export {AuthApi} from "./api/auth.ts";
export {ChannelsApi} from "./api/channels.ts";
export {ChannelApi, type BlockUserParams, type BatchInfoParams, type PostArticleParams, type UploadedImages} from "./api/channel.ts";
export {ArticleApi, type EditArticleParams} from "./api/article.ts";
export {CommentsApi, type PostCommentParams, type EditCommentParams} from "./api/comments.ts";
export {NotificationsApi} from "./api/notifications.ts";
export {MiscApi, type CreateVoteParams, type UploadParams} from "./api/misc.ts";
export {EmoticonsApi} from "./api/emoticons.ts";
export {UsersApi, type RecentQuery} from "./api/users.ts";
export {ReportsApi, type ReportTarget, type ReportForm, type SubmitReportParams} from "./api/reports.ts";
export {
    AdminApi,
    type UserInfo,
    type ChannelReport,
    type ChannelReportDetail,
    type ReportListQuery,
    type ReportAction,
    type AuditLog,
    type AuditQuery,
    type AuditTargetKind,
    type BlockedItem,
    type BlockedQuery,
} from "./api/admin.ts";
export {ArcaApiError} from "./errors.ts";
export * from "./types.ts";
export type {Http, HttpOptions} from "./internal/http.ts";