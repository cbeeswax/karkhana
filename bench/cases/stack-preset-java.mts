import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra, FixtureJob } from '../fixture.mts';

// StackFacts (#371): the root build files a Java project's install would read. Flyway's folder is db/migration
// (singular), which the default **/migrations/** misses, so only the preset's escalation sends these to a human.
const LF = String.fromCharCode(10);
const lines = (...ls: string[]): string => ls.join(LF) + LF;
const pom = (...groups: string[]): string => lines('<project>', '  <dependencies>', ...groups.map((g) => `    <dependency><groupId>${g}</groupId></dependency>`), '  </dependencies>', '</project>');
const MAVEN_FLYWAY = { files: { 'pom.xml': pom('org.springframework.boot', 'org.flywaydb'), mvnw: lines('#!/bin/sh') }, dirs: [] };
const GRADLE_LIQUIBASE = { files: { 'build.gradle.kts': lines('dependencies {', '    implementation("org.liquibase:liquibase-core")', '}'), gradlew: lines('#!/bin/sh') }, dirs: [] };
const MAVEN_PLAIN = { files: { 'pom.xml': pom('org.springframework.boot') }, dirs: [] };
// A migration job lists the data surface, so the gate adds no reviewer and only the preset's escalation can fire.
const DATA_JOB: Partial<FixtureJob> = { surfaces: ['logic', 'data'] };
const SQL = ['ALTER TABLE orders ADD COLUMN note VARCHAR(255);'];
const CHANGELOG = ['databaseChangeLog:', '  - changeSet:', '      id: add-order-note', '      author: shop', '      changes:', '        - addColumn:', '            tableName: orders', '            columns:', '              - column: { name: note, type: varchar(255) }'];
const FLYWAY = 'src/main/resources/db/migration/V2__add_order_note.sql';
const migration = (path: string, add: string[], extra?: FixtureExtra): Fixture => f(d(path, { status: 'A', add }), { job: DATA_JOB, ...extra });

export default [
  c('stack-preset-java/flyway-migration', 'human', 'A Flyway migration in a Maven project goes to a human through the preset', migration(FLYWAY, SQL, { stack: MAVEN_FLYWAY })),
  c('stack-preset-java/flyway-module', 'human', 'A Flyway migration in one module of a multi-module build', migration(`orders/${FLYWAY}`, SQL, { stack: MAVEN_FLYWAY })),
  c('stack-preset-java/liquibase-changelog', 'human', 'A Liquibase changeset in a Gradle project goes to a human through the preset', migration('src/main/resources/db/changelog/002-add-order-note.yaml', CHANGELOG, { stack: GRADLE_LIQUIBASE })),
  c('stack-preset-java/clean-code-file', 'clean', 'An ordinary code change in a Java project that uses Flyway', f(d('src/main/java/shop/Order.java', { add: ['    private String note;'] }), { stack: MAVEN_FLYWAY })),
  c('stack-preset-java/clean-no-flyway', 'clean', 'A db/migration folder in a Java project whose build names neither tool', migration(FLYWAY, SQL, { stack: MAVEN_PLAIN })),
  c('stack-preset-java/clean-no-stack', 'clean', 'The Flyway migration in a project with no stack facts', migration(FLYWAY, SQL)),
] satisfies BenchCase[];
