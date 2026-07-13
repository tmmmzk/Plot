FROM node:24-alpine AS build

ARG APP_VERSION=development

WORKDIR /app
COPY package*.json ./
RUN npm install

COPY . .
ENV VITE_APP_VERSION="${APP_VERSION}"
RUN npm run build

FROM nginx:1.31.2-alpine
ARG APP_VERSION=development

LABEL org.opencontainers.image.title="Plot frontend"
LABEL org.opencontainers.image.version="${APP_VERSION}"

COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
