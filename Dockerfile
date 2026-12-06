FROM node:24-bookworm-slim AS frontend
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM golang:1.26-bookworm AS backend
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY bolokaro/ ./bolokaro/
RUN CGO_ENABLED=0 go build -trimpath -o /out/bolokaro ./bolokaro

FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=backend /out/bolokaro /app/bolokaro
COPY --from=frontend /src/web/dist /app/web/dist
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/app/bolokaro"]
