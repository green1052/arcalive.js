/** DTO types for arca.live unofficial API client. */

export interface User {
    username: string;
    nickname: string;
    publicId?: number | null;
    point?: number | null;
    token?: string | null;
    profile_image?: string | null;
    uuid?: string | null;
    /** 광고 태그 구독 마스크. */
    ad_tags?: Record<string, boolean> | null;
    mute?: {users?: string[]; keywords?: string[]} | null;
}

/** POST /api/app/user/login 응답 - 발급된 Bearer 토큰 포함. */
export interface AuthUser extends User {
    token: string;
}

/** 사용자 차단(블록) 상태. */
export interface Block {
    id?: number;
    expiresAt?: string | null;
    description?: string | null;
    expired?: string | null;
}

/** 채널 권한 비트 - 게시/댓글/관리 등. */
export interface ChannelPermission {
    write?: boolean | null;
    comment?: boolean | null;
    block?: boolean | null;
    audit?: boolean | null;
    setNotices?: boolean | null;
    controlArticle?: boolean | null;
    deleteContents?: boolean | null;
    voiceComment?: boolean | null;
    channelInfo?: boolean | null;
    reportAccesible?: boolean | null;
}

/** 채널 카테고리 메타데이터. */
export interface Category {
    id: string;
    displayName: string;
    hiddenPreview?: boolean | null;
    preventDelete?: boolean | null;
    spoilerAlert?: boolean | null;
}

export interface Channel {
    name: string;
    slug: string;
    description?: string | null;
    categories: string[];
    categoryData: Category[];
    adTags?: number;
    subscribes?: number | null;
    modes?: { id: string; name: string }[] | null;
    contentType?: string | null;
    requireCategory?: boolean | null;
}

export interface ChannelMeta {
    slug: string;
    name: string;
    iconURL?: string | null;
    articleImage?: string | null;
    description?: string | null;
    subscribes?: number | null;
    notificates?: number | null;
}

/** 카테고리별 입력 placeholder 텍스트. */
export interface ChannelCategoryPlaceholder {
    article?: string | null;
    comment?: string | null;
}

/** 채널별 입력 placeholder 텍스트. */
export interface Placeholder {
    article?: string | null;
    comment?: string | null;
    category?: Record<string, ChannelCategoryPlaceholder> | null;
}

/** 채널 경고 배너. */
export interface ChannelWarn {
    id?: string | null;
    text?: string | null;
}

/** 통화 단위. */
export interface CurrencyEntity {
    currency: number;
}

/** 환율 테이블. */
export interface ExchangeEntity {
    USD?: CurrencyEntity;
    "100JPY"?: CurrencyEntity;
    EUR?: CurrencyEntity;
}

export interface ChannelResponse {
    channel: Channel;
    permission: ChannelPermission;
    subscribed?: boolean | null;
    captcha?: boolean | null;
    wiki?: boolean | null;
    placeholder?: Placeholder | null;
    iconURL?: string | null;
    currency?: ExchangeEntity | null;
    warn?: ChannelWarn | null;
}

/** 댓글 첨부(이미지/음성 등). */
export interface CommentAttachment {
    id: number;
    url: string;
    attachmentType: string;
}

export interface Comment {
    id: number;
    nickname?: string | null;
    publicId?: number | null;
    createdAt?: string | null;
    updatedAt?: string | null;
    contentType?: string | null;
    content?: string | null;
    gravatar?: string | null;
    ip?: string | null;
    depth?: number | null;
    block?: Block | null;
    role?: string | null;
    isReportable?: boolean | null;
    parentId?: number | null;
    attachmentURL?: string | null;
    attachments?: CommentAttachment[] | null;
    deleted?: boolean | null;
    disableNotification?: boolean | null;
}

/** 핫딜 금액/배송비 통화 필드. */
export interface ArticleFieldExchange {
    currency?: string | null;
    number?: number | null;
}

/** 핫딜 게시글 부가 정보. */
export interface ArticleField {
    name?: string | null;
    store?: string | null;
    link?: string | null;
    isClosed?: boolean | null;
    price?: ArticleFieldExchange | null;
    delivery?: ArticleFieldExchange | null;
}

export interface Article {
    id: number;
    nickname?: string | null;
    publicId?: number | null;
    title: string;
    category?: string | null;
    categoryDisplayName?: string | null;
    token?: string | null;
    viewCount?: number | null;
    commentCount: number;
    createdAt?: string | null;
    ratingUp: number;
    ratingDown: number;
    ratingUpIp: number;
    ratingDownIp: number;
    ip?: string | null;
    content?: string | null;
    boardSlug?: string | null;
    boardName?: string | null;
    isSensitive?: boolean | null;
    isEditable?: boolean | null;
    isReportable?: boolean | null;
    gravatar?: string | null;
    preventDelete?: boolean | null;
    comment?: Comment | null;
    role?: string | null;
    captcha?: boolean | null;
    thumbnailUrl?: string | null;
    channelPermission?: ChannelPermission | null;
    block?: Block | null;
    isBest?: boolean | null;
    isScraped?: boolean | null;
    isNotice?: boolean | null;
    isBestBlock?: boolean | null;
    isLive?: boolean | null;
    vote?: Vote[] | null;
    editor?: string | null;
    notice?: AppNotice | null;
    deal?: ArticleField | null;
    blockPreview?: boolean | null;
    isSpoilerAlert?: boolean | null;
    isUser?: boolean | null;
    mark?: "image" | "best" | string | null;
    rateValue?: number | null;
    isRelay?: boolean | null;
    liveConfig?: LiveConfig | null;
    disableNotification?: boolean | null;
}

/** 게시글 목록 응답. `next`는 다음 요청 쿼리에 그대로 병합할 커서. */
export interface ArticlesResponse {
    articles?: Article[] | null;
    next?: Record<string, string> | null;
}

/** 평가(추천/비추천) 카운트. */
export interface Rating {
    id: number;
    ratingUp: number;
    ratingDown: number;
    ratingUpIp: number;
    ratingDownIp: number;
}

/** 범용 결과 응답 - result(성공 여부), id, message. */
export interface Result {
    id?: number | null;
    result?: boolean | null;
    message?: string | null;
}

/** 단일 토큰 응답. */
export interface TokenBundle {
    token: string;
}

export interface NotificationBoard {
    name: string;
    slug: string;
}

export interface NotificationArticleRef {
    id: number;
    title: string;
}

export interface NotificationCommentRef {
    id: number;
    content: string;
    content_type: string;
}

export interface Notification {
    token?: string | null;
    is_read: boolean;
    created_at: number;
    icon_url?: string | null;
    attachment_url?: string | null;
    type?: string | null;
    title?: string | null;
    content?: string | null;
    username?: string | null;
    link?: string | null;
    board?: NotificationBoard | null;
    article?: NotificationArticleRef | null;
    comment?: NotificationCommentRef | null;
}

/** 알림 목록 응답. */
export interface NotificationBundle {
    notifications: Notification[];
}

/** 에러 응답 본문. */
export interface ExceptionResponse {
    message?: string | null;
    result?: boolean | null;
    blocked?: Block | null;
}

/** 게시글 첨부 투표 정보. */
export interface Vote {
    title?: string | null;
    uuid?: string | null;
    expired?: boolean | null;
    uri?: string | null;
    webtoken?: string | null;
}

/** 투표 생성 응답. */
export interface VoteResponse {
    voteId: string;
}

/** 라이브 콤보 이모티콘 설정. */
export interface LiveConfigComboEmoticon {
    enable: boolean;
    max: number;
}

export interface LiveConfig {
    comboEmoticon?: LiveConfigComboEmoticon | null;
}

/** 앱 버전 응답 - result(버전 문자열), url(업데이트 링크). */
export interface Version {
    result: string;
    url?: string | null;
}

/** 서비스 공지. */
export interface AppNotice {
    text: string;
    href?: string | null;
    class?: string | null;
    type?: string | null;
}

/** GET /api/notice 응답. */
export interface NoticeResponse {
    notice: AppNotice;
}

/** 뉴스 항목. */
export interface NewsArticle {
    title: string;
    link: string;
}

/** GET /api/bywiki.json 응답. */
export interface NewsBundle {
    articles: NewsArticle[];
}

export interface Emoticon {
    id: number;
    imageUrl?: string | null;
}

export interface EmoticonSet {
    id: number;
    thumbnail?: string | null;
    /** 세트 이름. */
    title?: string | null;
    count?: number;
}

/** 첨부파일 -> 이모티콘 id 응답. */
export interface EmoticonIdBundle {
    emoticonId?: number | null;
}

/** 업로드 결과 - idx와 url. */
export interface UploadResponse {
    idx?: number | null;
    url?: string | null;
}

/** 채널 배치 작업 응답. */
export interface BatchResponse {
    success?: Result[] | null;
    failed?: Result[] | null;
}

export interface RecentArticle {
    id: number;
    title: string;
    commentCount: number;
    boardName?: string | null;
    createdAt?: string | null;
    slug?: string | null;
}

export interface RecentComment {
    id: number;
    slug?: string | null;
    articleId?: number | null;
    contentType?: string | null;
    content?: string | null;
    image?: string | null;
    attachmentId?: number | null;
    createdAt?: string | null;
    boardName?: string | null;
}

export interface UserProfile {
    backgroundImage?: string | null;
    description?: string | null;
    profileImage?: string | null;
}

/** GET /api/app/users/recent 응답 - 최근 활동. */
export interface RecentBundle {
    activityTiles?: Record<string, string>[][] | null;
    articles?: RecentArticle[] | null;
    comments?: RecentComment[] | null;
    userprofile?: UserProfile | null;
}

/** 채널 게시글 목록 쿼리 파라미터. */
export interface ChannelArticlesQuery {
    mode?: string;
    sort?: string;
    cut?: number;
    category?: string;
    limit?: number;
    target?: string;
    keyword?: string;

    [key: string]: string | number | boolean | undefined;
}

/** 스크랩 목록 쿼리 파라미터. */
export interface ScrapListQuery {
    p?: number;
    keyword?: string;

    [key: string]: string | number | undefined;
}

/** 댓글 목록 쿼리 파라미터. */
export interface CommentsListQuery {
    since?: number;
    limit?: number;

    [key: string]: string | number | undefined;
}

/** 게시글 작성 결과 - 생성된 게시글의 slug와 id. */
export interface ArticlePostingMetadata {
    slug: string;
    articleId: number;
}

/** 알림 일괄 처리 액션 (POST /api/v2/notifications). */
export type NotificationAction = "read" | "delete" | "ignore" | (string & {});

/** 채널 배치 작업 액션 (POST /api/app/info/batch/{slug}). */
export type BatchAction =
    | "delete"
    | "block"
    | "chgCategory"
    | "blockBest"
    | "unblockBest"
    | "setLive"
    | "removeLive"
    | "resetRatingIp"
    | "resetDeRatingIp"
    | (string & {});

/** 텍스트 광고 옵션. */
export interface TextAdOptionsResponse {
    marquee?: boolean | null;
    rainbow?: boolean | null;
}

/** GET /api/textad 응답. */
export interface TextAdResponse {
    content?: string | null;
    link?: string | null;
    options?: TextAdOptionsResponse | null;
}
