# Keep the tag on the same version as @playwright/test in package.json.
FROM mcr.microsoft.com/playwright:v1.65.0-noble

WORKDIR /e2e
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
# A no-op while the tag and package.json agree; otherwise it fetches the browser the package expects.
RUN npx playwright install chromium
COPY . .
CMD ["npx", "playwright", "test"]
