import type {Http} from "./http.ts";

/** (json) -> items + 다음 페이지 쿼리. next가 비어있으면 종료. */
export type PageParser<T> = (json: unknown) => {items: T[]; next?: Record<string, string>};

export async function* paginateItems<T>(
    http: Http,
    path: string,
    query: Record<string, string | number | boolean | undefined> | undefined,
    parse: PageParser<T>
): AsyncGenerator<T> {
    let cursor: Record<string, string> | undefined;
    for (;;) {
        const {items, next} = parse(await http.api.get(path, {searchParams: {...query, ...cursor}}).json());
        yield* items;
        if (!next || Object.keys(next).length === 0 || JSON.stringify(next) === JSON.stringify(cursor)) return;
        cursor = next;
    }
}
