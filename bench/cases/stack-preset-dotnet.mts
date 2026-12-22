import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra, FixtureJob } from '../fixture.mts';

// StackFacts (#370): the root files a .NET project's install would read, and the project files its root solution lists.
const LF = String.fromCharCode(10);
const BS = String.fromCharCode(92);
const lines = (...ls: string[]): string => ls.join(LF) + LF;
const HEAD = ['', 'Microsoft Visual Studio Solution File, Format Version 12.00', '# Visual Studio Version 17'];
const listed = (path: string, i: number): string[] => [`Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "P${i}", "${path.split('/').join(BS)}", "{6D3A1C52-1E0B-4F5E-9C1D-2A1B3C4D5E6${i}}"`, 'EndProject'];
const sln = (...paths: string[]): string => lines(...HEAD, ...paths.flatMap(listed), 'Global', 'EndGlobal');
const csproj = (...packages: string[]): string => lines('<Project Sdk="Microsoft.NET.Sdk">', '  <ItemGroup>', ...packages.map((p) => `    <PackageReference Include="${p}" />`), '  </ItemGroup>', '</Project>');
const WEB = 'src/Shop.Web/Shop.Web.csproj';
const DATA = 'src/Shop.Data/Shop.Data.csproj';
const EF = 'Microsoft.EntityFrameworkCore.SqlServer';
const SOLUTION = { files: { 'Shop.sln': sln(WEB, DATA), [WEB]: csproj(), [DATA]: csproj(EF) }, dirs: [] };
const SLNX = { files: { 'Shop.slnx': lines('<Solution>', `  <Project Path="${WEB}" />`, `  <Project Path="${DATA}" />`, '</Solution>'), [WEB]: csproj(), [DATA]: csproj(EF) }, dirs: [] };
const CENTRAL = { files: { 'Shop.sln': sln(WEB, DATA), 'Directory.Packages.props': lines('<Project>', '  <ItemGroup>', '    <PackageVersion Include="Microsoft.EntityFrameworkCore.Design" Version="9.0.0" />', '  </ItemGroup>', '</Project>'), [WEB]: csproj(), [DATA]: csproj('Npgsql.EntityFrameworkCore.PostgreSQL') }, dirs: [] };
const ROOT = { files: { 'Shop.Api.csproj': csproj(EF) }, dirs: [] };
const NO_EF = { files: { 'Shop.sln': sln(WEB, DATA), [WEB]: csproj(), [DATA]: csproj('Dapper') }, dirs: [] };
const UNLISTED = { files: { 'Shop.sln': sln(WEB), [WEB]: csproj(), [DATA]: csproj(EF) }, dirs: [] };
// A migration job lists the data surface, so the gate adds no reviewer and only the preset's escalation can fire.
const DATA_JOB: Partial<FixtureJob> = { surfaces: ['logic', 'data'] };
const MIGRATION = [
  'using Microsoft.EntityFrameworkCore.Migrations;',
  '',
  'namespace Shop.Data.Migrations;',
  '',
  'public partial class AddOrderNote : Migration',
  '{',
  '    protected override void Up(MigrationBuilder migrationBuilder)',
  '    {',
  '        migrationBuilder.AddColumn<string>(name: "Note", table: "Orders", nullable: true);',
  '    }',
  '',
  '    protected override void Down(MigrationBuilder migrationBuilder)',
  '    {',
  '        migrationBuilder.DropColumn(name: "Note", table: "Orders");',
  '    }',
  '}',
];
const PATH = 'src/Shop.Data/Migrations/20240101000000_AddOrderNote.cs';
const migration = (path: string, extra?: FixtureExtra): Fixture => f(d(path, { status: 'A', add: MIGRATION }), { job: DATA_JOB, ...extra });

export default [
  c('stack-preset-dotnet/solution-project', 'human', 'An EF Core migration in a project the solution lists goes to a human through the preset', migration(PATH, { stack: SOLUTION })),
  c('stack-preset-dotnet/slnx-solution', 'human', 'The same migration where the solution is an .slnx file', migration(PATH, { stack: SLNX })),
  c('stack-preset-dotnet/central-packages', 'human', 'An EF Core migration where only Directory.Packages.props names an EF Core package', migration(PATH, { stack: CENTRAL })),
  c('stack-preset-dotnet/root-project', 'human', 'An EF Core migration of a lone project at the root', migration('Migrations/20240101000000_AddOrderNote.cs', { stack: ROOT })),
  c('stack-preset-dotnet/clean-code-file', 'clean', 'An ordinary code change in a .NET project that uses EF Core', f(d('src/Shop.Data/Order.cs', { add: ['    public string? Note { get; set; }'] }), { stack: SOLUTION })),
  c('stack-preset-dotnet/clean-no-ef', 'clean', 'A Migrations folder in a .NET project without EF Core', migration(PATH, { stack: NO_EF })),
  c('stack-preset-dotnet/clean-no-stack', 'clean', 'The EF Core migration in a project with no stack facts', migration(PATH)),
  c('stack-preset-dotnet/clean-unlisted-project', 'clean', 'The migration where only a project the solution does not list references EF Core', migration(PATH, { stack: UNLISTED })),
] satisfies BenchCase[];
