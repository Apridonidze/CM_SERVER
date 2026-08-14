FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npx tsc --rootDir src --outDir dist

FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
RUN npx playwright install --with-deps chromium && chmod -R a+rX /ms-playwright

COPY --from=build /app/dist ./dist
COPY --from=build /app/src/dictionaries ./dist/dictionaries
COPY --from=build /app/src/prompts ./dist/prompts
COPY public ./public

USER node
EXPOSE 8080

CMD ["node", "dist/server.js"]
