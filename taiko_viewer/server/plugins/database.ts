import { closePostgres } from "../infrastructure/da2/connection";

export default defineNitroPlugin(app => {
  app.hooks.hook("close", closePostgres);
});
