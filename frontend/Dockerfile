FROM node:24.21.0-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1 AS build

ARG APP_VERSION=development

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .
ENV VITE_APP_VERSION="${APP_VERSION}"
RUN npm run build

FROM nginx:1.31.6-alpine@sha256:d0a6faaed2491faecdb9021f449e8edd7b1bbba246fe2ddf7eba63cccd5b9803
ARG APP_VERSION=development

LABEL org.opencontainers.image.title="Plot frontend"
LABEL org.opencontainers.image.version="${APP_VERSION}"

COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
