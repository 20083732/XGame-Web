FROM python:3.13-alpine AS runtime
WORKDIR /app
RUN mkdir data CD-DA saves
COPY start.py disc.py ./
COPY web/index.html web/style.css web/game.js web/xgame.svg ./web/
USER 1000:1000
EXPOSE 19898
STOPSIGNAL SIGINT
HEALTHCHECK --interval=15s --timeout=3s --start-period=15s --retries=3 \
  CMD ["python", "-B", "-c", "import http.client, sys; c=http.client.HTTPConnection('127.0.0.1',19898,timeout=2); c.request('HEAD','/'); sys.exit(c.getresponse().status != 200)"]
ENTRYPOINT ["python", "-B", "-u", "start.py", "--container"]

# Only the optional TypeScript target needs the compiler at startup.
FROM runtime AS ts
USER root
COPY package.json package-lock.json ./
RUN apk add --no-cache nodejs npm \
    && npm ci --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force
COPY build.cjs ./
COPY src/app.ts src/audio.ts src/engine.ts src/native.ts src/screen.ts ./src/
USER 1000:1000
CMD ["--mode", "ts"]

# The default build serves the versioned bundle with just Python.
FROM runtime AS js
CMD ["--mode", "js"]
