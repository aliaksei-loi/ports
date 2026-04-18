export type Port = {
  port: number;
  pid: number;
  process: string;
  command: string;
  user: string;
  addr: string;
  proto: 'TCP';
  startedAt: Date | null;
  cwd: string | null;
  project: string | null;
  parentPid: number | null;
};
