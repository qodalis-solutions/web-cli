# Content plugin: who comments (host commenter hook)

Date: 2026-12-16. Servers 1.0.0-beta.46. Extends `2026-12-14-content-plugin-design.md` and
`2026-12-16-content-public-comments-design.md`. Found by ratebell#238.

## Problem

The public comment routes identify the commenter by the CLI principal. A host whose site users are not
CLI users (RateBell: only staff are CLI users, by design) cannot let its signed-in readers comment, and
the comment's `authorName` is the principal's user name, which may be an email address (made public).

## Contract

A content option, the **commenter** hook:

- .NET: `ContentOptions.Commenter(Func<HttpContext, CancellationToken, ValueTask<ContentCommenter?>>)`,
  `public sealed record ContentCommenter(string UserId, string Name)`.
- Node: `commenter?: (req: Request) => ContentCommenter | null | Promise<ContentCommenter | null>`,
  `interface ContentCommenter { userId: string; name: string }` (builder method `commenter(fn)` too).
- Python: `commenter: Callable[[Request], ContentCommenter | None | Awaitable[ContentCommenter | None]] | None`,
  `ContentCommenter(user_id: str, name: str)` (builder method too).

When the hook is set, the public comment routes (list, post, edit, delete, report) identify the caller
**only** through it: `userId` is the author id (stored as `authorUserId`, compared for `mine`, edit/delete
ownership and report de-duplication), `name` is the stored `authorName` (trimmed, 1-80 chars; a longer
name is cut to 80, an empty one is refused by the hook's host, the plugin answers 400 `invalid` if it gets
one). Returning null means signed out (guests rules apply). The CLI principal is not consulted on those
routes. An exception in the hook answers 500 (logged), never anonymous access.

When the hook is not set, behaviour is unchanged (CLI principal; `authorName` is its user name).

Moderation (admin API, `comments:moderate`) is unchanged and still uses CLI permissions. Notifications
for pending comments unchanged.

Caching: an answer computed with a non-null commenter is private (`Cache-Control: private`), like answers
for a signed-in CLI principal today.

## Tests (each server)

Hook set: a hook user posts (author name from the hook, `mine` true for them, false for another hook
user), edits and deletes own, cannot edit another's (403 `not_comment_author`), report de-duplicated per
hook user; hook returns null → 401 `sign_in_required` with guests off; hook throws → 500; a CLI principal
without the hook user is treated as signed out when the hook is set. Hook not set: existing behaviour.
