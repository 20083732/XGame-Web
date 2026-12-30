FROM node:24-alpine
WORKDIR /app
RUN apk add --no-cache python3 && mkdir data CD-DA saves
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY start.ts backend.py disc.py ./
COPY tools/player.ts ./tools/
COPY src/app.ts src/audio.ts src/engine.ts src/native.ts src/screen.ts ./src/
COPY web/index.html web/style.css web/xgame.svg ./web/
USER node
EXPOSE 19898
STOPSIGNAL SIGINT
HEALTHCHECK --interval=15s --timeout=3s --start-period=15s --retries=3 \
  CMD ["python3", "-B", "-c", "import http.client, sys; c=http.client.HTTPConnection('127.0.0.1',19898,timeout=2); c.request('HEAD','/'); sys.exit(c.getresponse().status != 200)"]
ENTRYPOINT ["node", "--experimental-strip-types", "start.ts", "--container"]
