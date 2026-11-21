FROM node:24.22.2-alpine@sha256:a34ab6d7f6f4813f4d0c5469d74685604b962fbdbf5793a7bc7b4998ecb867c8 AS build

ARG APP_VERSION=development

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .
ENV VITE_APP_VERSION="${APP_VERSION}"
RUN npm run build

FROM nginx:1.31.7-alpine@sha256:892bb2152464f0c5d8972593a5f5afaf8054552580b699d95f8ff4af08c2d33d
ARG APP_VERSION=development

LABEL org.opencontainers.image.title="Plot frontend"
LABEL org.opencontainers.image.version="${APP_VERSION}"

COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
