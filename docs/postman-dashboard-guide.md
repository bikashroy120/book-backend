# Dashboard API Postman Collection

`postman-dashboard.json` is a new collection organized around the dashboard roles and menus. `postman.json` covers the same endpoints grouped by API module. Some endpoints appear in more than one dashboard when they are shared by multiple screens or roles.

## Import and configure

1. If an older `Hosonta Prokashon API — Dashboard` collection is already
   imported, remove that collection first. Postman does not refresh an
   imported collection when its source JSON changes.
2. In Postman, choose **Import** and select the latest `postman-dashboard.json`.
   API request URLs are saved in the collection as `{{baseUrl}}/...`; the
   default collection variable resolves to `http://localhost:3000/api/v1`. The
   Vercel Cron request uses `{{vercelUrl}}` instead.
   After import, open a request and confirm its URL field is populated.
3. Open the collection's **Variables** and set:
   - `baseUrl` to the backend API root, including `/api/v1` (the default is `http://localhost:3000/api/v1`).
   - `emailOrPhone` and `password` to credentials for a test account.
   - `verificationToken` to the token received by email before running **GET /auth/verify-email**.
   - `vercelUrl` to the deployed site's origin, without a trailing slash, only if using the Vercel Cron request.
   - `cronSecret` to the configured cron secret, only if using that request.
4. Replace ID and other placeholder variables (such as `bookId`, `orderId`, or `authorId`) with valid values for your test data.
   - `provider` is `STEADFAST` or `PATHAO`; `cityId` and `zoneId` are numeric Pathao IDs.
   - `conversationId` is used for support conversations, group chats, and direct chats.
   - `webhookSecret` is only needed for the **Courier Webhooks** requests.

Do not put production credentials or tokens in a shared collection or commit them to source control.

## Authentication

Protected requests inherit Bearer authentication using `{{accessToken}}`.

1. Run **Authentication → Login**. On a successful response, its Postman test script saves `accessToken` and `refreshToken` as collection variables.
2. Run protected requests using the saved access token.
3. If the access token expires, run **Refresh access token**. It sends `{{refreshToken}}`; sign in again if refresh fails.

Authentication and public requests do not inherit the collection's bearer token.

### Guest support chat

Run **Public Store → Support Chat → Start guest chat session** first. Its test script saves `guestToken`, which the other Support Chat requests send as `x-chat-guest-token`. To test as a signed-in customer, set the request's authorization to Bearer `{{accessToken}}` and disable that header.

## Collection folders

- **Authentication** — account registration, login, refresh, and related auth endpoints.
- **Uploads** — upload signature/confirmation and image, PDF, and manuscript uploads. File upload requests use `multipart/form-data` with the field name `file`.
- **Admin Dashboard**, **Moderator Dashboard**, **Author Dashboard**, **Employee Dashboard**, and **User Dashboard** — requests are grouped under the corresponding dashboard menu names.
- **Public Store** — public storefront, book package, and support chat endpoints.
- **Courier Webhooks** — the calls Steadfast and Pathao make to the backend, authenticated with `{{webhookSecret}}`.
- **Deployment** — Vercel scheduled-book publishing endpoint. It uses `{{vercelUrl}}` and `Authorization: Bearer {{cronSecret}}`.

The Employee **Expense Profiles** menu is intentionally empty: there is no matching employee-authorized API in the backend; the related cost APIs require admin access.

Courier booking, shipment tracking, and fraud checks are in **Online Orders**. Courier credentials and webhooks are in **Admin Dashboard → Courier Integration**, and the fraud check API key is in **Admin Dashboard → Settings**.

## Filters, pagination, and enums

- Optional query parameters are included but disabled by default. Enable a parameter in the request's **Params** tab to apply it.
- Paginated endpoints commonly use `page` (1-based) and `limit` (default 20, maximum 100). A `search` parameter is included only for endpoints that support it.
- Filter and enum parameters include their supported values in the parameter description. Body enum values are documented in the request description. JSON does not support comments, so enum notes are kept in Postman descriptions rather than inserted into JSON bodies.
- Update example dates, filters, and IDs to match the endpoint and test data.

## Notes

- The collection's default base URL is local. Set it to the correct environment before sending requests.
- Use a development or staging environment and valid test data. Requests that create or modify records are marked in their descriptions.
- The collection contains no embedded account credentials or real tokens.
