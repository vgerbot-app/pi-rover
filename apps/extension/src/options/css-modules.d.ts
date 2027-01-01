// Side-effect CSS imports are handled by Vite at build time; this ambient
// declaration lets tsc accept `import "@/main-shared/styles.css"`.
declare module "*.css";
