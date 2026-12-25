import calendar from "./calendar";
import chat from "./chat";
import common from "./common";
import dashboard from "./dashboard";
import errors from "./errors";
import habits from "./habits";
import login from "./login";
import notes from "./notes";
import projects from "./projects";
import settings from "./settings";
import shell from "./shell";
import tasks from "./tasks";

const en = {
  common,
  shell,
  dashboard,
  tasks,
  notes,
  calendar,
  habits,
  projects,
  chat,
  settings,
  login,
  errors,
} as const;

export default en;
