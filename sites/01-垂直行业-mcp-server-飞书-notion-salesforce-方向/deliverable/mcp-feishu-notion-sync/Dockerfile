FROM node:20-alpine

WORKDIR /app

# 零依赖：无需 npm install，直接拷贝源码
COPY src ./src
COPY test ./test
COPY docs ./docs
COPY package.json ./
COPY .env.example ./

ENV NODE_ENV=production
# stdio transport：以 MCP 客户端拉起进程的方式运行
CMD ["node", "src/index.js"]
