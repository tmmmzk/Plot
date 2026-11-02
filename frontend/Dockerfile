FROM node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53 AS build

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
