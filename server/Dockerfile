FROM node:22-alpine
WORKDIR /app
COPY package.json index.mjs admin.html ./
ENV HOST=0.0.0.0
ENV PORT=8787
ENV PUBLIC_URL=https://deskdock.sixuw.cn
ENV DATA_DIR=/app/data
EXPOSE 8787
CMD ["node", "index.mjs"]
