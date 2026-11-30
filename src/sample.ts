export const SAMPLE = `name: shop
services:
  proxy:
    image: nginx:1.27
    ports:
      - "80:80"
      - "443:443"
    depends_on: [web, api]
    networks: [front]

  web:
    build: ./web
    environment:
      API_URL: http://api:8000
    networks: [front]

  api:
    build:
      context: ./api
      dockerfile: Dockerfile.prod
    environment:
      DATABASE_URL: postgres://shop:\${DB_PASSWORD}@db:5432/shop
      REDIS_URL: redis://cache:6379/0
      SEARCH_HOST: search
      JWT_SECRET: change-me
    depends_on:
      db:
        condition: service_healthy
      cache:
        condition: service_started
    expose: ["8000"]
    networks: [front, back]

  worker:
    build: ./api
    command: celery -A shop worker --broker redis://cache:6379/1
    environment:
      DATABASE_URL: postgres://shop:\${DB_PASSWORD}@db:5432/shop
    depends_on: [db, cache]
    networks: [back]

  db:
    image: postgres:16
    environment:
      POSTGRES_USER: shop
      POSTGRES_PASSWORD: \${DB_PASSWORD}
      POSTGRES_DB: shop
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U shop"]
      interval: 5s
      retries: 10
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./db/init:/docker-entrypoint-initdb.d:ro
    networks: [back]

  cache:
    image: redis:7
    volumes: [redisdata:/data]
    networks: [back]

  search:
    image: opensearchproject/opensearch:2
    networks:
      back:
        aliases: [es]
    volumes: [searchdata:/usr/share/opensearch/data]

  adminer:
    image: adminer
    ports: ["127.0.0.1:8081:8080"]
    environment:
      ADMINER_DEFAULT_SERVER: db
    networks: [front]

networks:
  front: {}
  back:
    internal: true

volumes:
  pgdata: {}
  redisdata: {}
  searchdata: {}
`;
