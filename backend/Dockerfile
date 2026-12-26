# One image per program: docker build --build-arg SERVICE=gateway-service backend
FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
COPY . .
ARG SERVICE
RUN ./gradlew --no-daemon -q ":${SERVICE}:bootJar" && cp "${SERVICE}/build/libs/${SERVICE}.jar" /app.jar

# Not Alpine: the face library needs glibc.
FROM eclipse-temurin:21-jre
RUN useradd --system --uid 10001 dronez
COPY --from=build /app.jar /app.jar
USER dronez
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=70", "-jar", "/app.jar"]
