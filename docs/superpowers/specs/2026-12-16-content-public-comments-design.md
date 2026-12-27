# Content plugin: own comments and error codes on the public API

Date: 2026-12-16. Servers 1.0.0-beta.45. Extends `2026-12-14-content-plugin-design.md`. Needed by
ratebell#238 (comments on RateBell's blog). All three servers implement the same contract.

## 1. Own comments

Every public comment (`GET articles/{slug}/comments` items, the `POST` answer, the `PATCH` answer) gains:

- `mine` (bool): true when the caller is signed in and is the comment's author (`authorUserId` equals the
  caller's user id). Always present; false for guests and for signed-out callers.
- `editableUntil` (ISO 8601 date or null): for `mine` comments, `createdAt + editWindowMinutes`;
  null when the comment is not the caller's, or when `editWindowMinutes` is 0 (editing off). A date in the
  past is still returned (the client hides the buttons itself).

The author id itself is never returned. The list already includes the caller's own pending comments.

## 2. Error codes

Every error answer of the plugin keeps `{ error, field? }` and gains `code`, a stable snake_case string
clients translate by. Codes (by condition, identical in all servers):

| Condition | Status | code |
|---|---|---|
| article not found (public) | 404 | `article_not_found` |
| comments hidden on the article | 404 | `comments_unavailable` |
| comments closed | 403 | `comments_closed` |
| not signed in (comment, change, report when guests are off) | 401 | `sign_in_required` |
| body empty or over 5000 | 400 | `comment_body_invalid` |
| author name invalid (guests) | 400 | `author_name_invalid` |
| author email invalid (guests) | 400 | `author_email_invalid` |
| parent not a top-level comment of the article | 400 | `parent_invalid` |
| comment rate limit | 429 | `comment_rate_limited` |
| comment not found | 404 | `comment_not_found` |
| not the author | 403 | `not_comment_author` |
| edit window over | 403 | `edit_window_over` |
| report reason empty or over 500 | 400 | `report_reason_invalid` |
| report rate limit | 429 | `report_rate_limited` |
| any other validation error | 400 | `invalid` |
| any other not found / forbidden / conflict / too many | 404/403/409/429 | `not_found` / `forbidden` / `conflict` / `too_many_requests` |

The admin API returns the same `code` field (other validation errors there use `invalid` unless a
specific code above applies). Tests: each row of the table on the public routes, `mine` and
`editableUntil` for the author, another user, a guest and with `editWindowMinutes` 0.
