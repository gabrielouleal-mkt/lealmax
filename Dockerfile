FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# Banco e uploads devem ficar em um volume persistente montado em /var/data
ENV DATABASE_URL=file:/var/data/leal-max.db UPLOAD_DIR=/var/data/uploads PORT=3000
VOLUME ["/var/data"]
EXPOSE 3000
USER node
CMD ["node", "backend/src/server.js"]
