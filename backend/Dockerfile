FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags="-s -w" -o /out/tacla-backend ./cmd/server \
 && CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags="-s -w" -o /out/tacla ./cmd/tacla

FROM alpine:3.22
RUN apk add --no-cache ca-certificates \
 && addgroup -S tacla \
 && adduser -S -G tacla tacla \
 && mkdir -p /data \
 && chown tacla:tacla /data
USER tacla
WORKDIR /app
COPY --from=build /out/tacla-backend /usr/local/bin/tacla-backend
COPY --from=build /out/tacla /usr/local/bin/tacla
EXPOSE 8080
ENTRYPOINT ["tacla-backend"]
