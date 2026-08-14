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

## Test authentication

Create a one-hour JWT using a test username:

```bash
curl -X POST http://localhost:8080/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"test-user"}'
```

Routes can be protected by importing and applying `validateJwt`:

```ts
router.get("/private", validateJwt, (req, res) => {
  res.json({ user: req.user });
});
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
