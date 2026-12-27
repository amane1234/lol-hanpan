FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
ENV DATA_DIR=/data PORT=8080
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
