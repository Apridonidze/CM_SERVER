FROM node:24-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npx tsc --rootDir src --outDir dist

FROM node:24-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=build /app/src/dictionaries ./dist/dictionaries
COPY --from=build /app/src/prompts ./dist/prompts

USER node
EXPOSE 8080

CMD ["node", "dist/server.js"]
