# Website Scraper

## Start locally

Install dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev
```

The server runs at:

```text
http://localhost:8080
```

## Scrape one page

```bash
curl -X POST "http://localhost:8080/scrape?url=https%3A%2F%2Fexample.com"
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