/** 结构化日志：每行一个 JSON，方便 grep 与事后对账。 */
export type LogFields = {
  jobId?: string;
  stage: string;
  ms?: number;
  model?: string;
  tokens?: number;
  [k: string]: unknown;
};

export function log(fields: LogFields) {
  const line = JSON.stringify({ time: new Date().toISOString(), ...fields });
  console.log(line);
}
