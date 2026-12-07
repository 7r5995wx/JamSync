FROM eclipse-temurin:21-jdk-alpine AS build
WORKDIR /app
COPY pom.xml .
COPY .mvn .mvn
COPY mvnw .
RUN chmod +x mvnw
COPY src src
RUN apk add --no-cache maven && ./mvnw -B -DskipTests package

# Debian/glibc JRE avoids Alpine musl IPv6 DNS issues on Railway private networking (*.railway.internal)
FROM eclipse-temurin:21-jre-jammy
WORKDIR /app
RUN groupadd -r jamsync && useradd -r -g jamsync jamsync
COPY --from=build /app/target/*.jar app.jar
USER jamsync
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-jar", "/app/app.jar"]
