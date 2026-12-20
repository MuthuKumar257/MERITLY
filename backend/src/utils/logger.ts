export interface LogContext {
  requestId?: string;
  userId?: string;
  action?: string;
  [key: string]: unknown;
}

function writeLog(level: 'INFO' | 'WARN' | 'ERROR', message: string, context?: LogContext): void {
  if (process.env.NODE_ENV === 'test' && level === 'INFO') {
    return;
  }
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...context,
  };
  const line = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info: (message: string, context?: LogContext) => writeLog('INFO', message, context),
  warn: (message: string, context?: LogContext) => writeLog('WARN', message, context),
  error: (message: string, context?: LogContext) => writeLog('ERROR', message, context),
};
