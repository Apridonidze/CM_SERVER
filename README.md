## Start locally

Install dependencies:

```bash
npm install
npm run dev
```

The server runs at:

```text
http://localhost:8080
```

Set a JWT signing secret before starting the server:

```bash
JWT_SECRET=replace-with-a-long-random-secret npm run dev
```

## Authentication API

### `POST /auth/login`

Create a one-hour JWT using a test username:

```bash
curl -X POST http://localhost:8080/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"test-user"}'
```

Successful response:

```json
{
  "success": true,
  "token": "JWT_TOKEN",
  "user": {
    "id": "MONGODB_USER_ID",
    "username": "test-user"
  }
}
```

The `username` field is required and must be a non-empty string. Logging in
creates the user in the MongoDB `users` collection, or reuses the existing user
when the username already exists (case-insensitively).

Routes can be protected by importing and applying `validateJwt`:

```ts
router.get("/private", validateJwt, (req, res) => {
  res.json({ user: req.user });
});
```

Protected endpoints expect the token in the `Authorization: Bearer JWT_TOKEN`
header. Missing, invalid, and expired tokens return HTTP `401`.

## Requirements API

### `POST /requirements`

The requirements endpoint is JWT-protected. Its `userId` is taken from the JWT
and stored as an `ObjectId` referencing the user in the `users` collection. A
client-provided `userId` is never used.

Request fields:

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `productName` | Yes | string | Name of the product to source |
| `quantity` | Yes | positive number | Requested amount |
| `unit` | No | string | Quantity unit, such as `pieces` or `kg` |
| `description` | No | string | Additional product details |
| `specifications` | No | object | Product-specific properties |
| `targetPrice` | No | non-negative number | Desired price |
| `currency` | No | three-letter string | Currency code such as `USD` |
| `requiredBy` | No | date string | Desired delivery date |

```bash
curl -X POST http://localhost:8080/requirements \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "productName": "Stainless steel bolts",
    "quantity": 1000,
    "unit": "pieces",
    "description": "For outdoor construction",
    "specifications": { "size": "M8", "grade": "A4-80" },
    "targetPrice": 0.25,
    "currency": "USD",
    "requiredBy": "2026-10-01"
  }'
```

Successful requests return HTTP `201` with the inserted requirement:

```json
{
  "success": true,
  "requirement": {
    "id": "MONGODB_REQUIREMENT_ID",
    "userId": "MONGODB_USER_ID",
    "productName": "Stainless steel bolts",
    "quantity": 1000,
    "status": "open",
    "createdAt": "2026-08-14T00:00:00.000Z",
    "updatedAt": "2026-08-14T00:00:00.000Z"
  }
}
```

## Scrape a whole website

```bash
curl -X POST "http://localhost:8080/scrape-site?url=https%3A%2F%2Fexample.com"
```

## Start with Docker

Build the image:

```bash
docker build -t scraper-server .
```

Run the container:

```bash
docker run --rm -p 8080:8080 scraper-server
```
