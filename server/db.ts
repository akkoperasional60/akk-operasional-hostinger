import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

let pool: mysql.Pool | null = null;
let circuitOpenUntil = 0;
let consecutiveFailures = 0;
let localLoopbackRefusedInPreview = false;
const CIRCUIT_BREAKER_COOLDOWN_MS = 5000;

function isPreviewOrCloudRun(): boolean {
  return Boolean(process.env.K_SERVICE) || process.env.NODE_ENV !== 'production';
}

function isLoopbackDbHost(): boolean {
  const host = String(process.env.DB_HOST || 'localhost').trim().toLowerCase();
  return !host || host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function hasDatabaseEnvVars(): boolean {
  return Boolean(
    String(process.env.DB_NAME || '').trim() &&
    String(process.env.DB_USER || '').trim() &&
    String(process.env.DB_PASSWORD || '').trim()
  );
}

export function isDatabaseConfigured(): boolean {
  if (localLoopbackRefusedInPreview && isPreviewOrCloudRun()) {
    return false;
  }
  return hasDatabaseEnvVars();
}

export function isCircuitOpen(): boolean {
  return Date.now() < circuitOpenUntil;
}

export function resetCircuitBreaker(): void {
  circuitOpenUntil = 0;
  consecutiveFailures = 0;
  localLoopbackRefusedInPreview = false;
}

async function resetPoolQuietly(): Promise<void> {
  const prev = pool;
  pool = null;
  if (prev) {
    try {
      await prev.end();
    } catch {}
  }
}

function isTransientConnectionError(err: any): boolean {
  const errCode = String(err?.code || '');
  const errMsg = String(err?.message || '').toLowerCase();
  return (
    errCode === 'PROTOCOL_CONNECTION_LOST' ||
    errCode === 'ECONNRESET' ||
    errCode === 'EPIPE' ||
    errCode === 'ER_SERVER_SHUTDOWN' ||
    errCode === 'ETIMEDOUT' ||
    errCode === 'ECONNREFUSED' ||
    errCode === 'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR' ||
    errMsg.includes('connection lost') ||
    errMsg.includes('pool is closed') ||
    errMsg.includes('closed state') ||
    errMsg.includes('econnreset')
  );
}

function handleConnectionFailure(err: any): void {
  consecutiveFailures++;
  const errCode = String(err?.code || '');
  const errMsg = String(err?.message || '');
  const isConnErr =
    isTransientConnectionError(err) ||
    errCode === 'ENOTFOUND' ||
    errCode === 'EHOSTUNREACH' ||
    errMsg.includes('connect');

  if (isConnErr && isPreviewOrCloudRun() && isLoopbackDbHost()) {
    localLoopbackRefusedInPreview = true;
    circuitOpenUntil = Date.now() + 24 * 60 * 60 * 1000;
    return;
  }

  if (isConnErr && consecutiveFailures >= 4) {
    circuitOpenUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
    if (!isPreviewOrCloudRun()) {
      console.warn(
        `[Database] Koneksi terputus (${errMsg || errCode}). Pool akan mencoba menyambung ulang otomatis.`
      );
    }
  }
}

function assertDatabaseConfig(): void {
  const missing: string[] = [];
  if (!String(process.env.DB_NAME || '').trim()) missing.push('DB_NAME');
  if (!String(process.env.DB_USER || '').trim()) missing.push('DB_USER');
  if (!String(process.env.DB_PASSWORD || '').trim()) missing.push('DB_PASSWORD');
  if (missing.length > 0) {
    throw new Error(`Database belum dikonfigurasi: ${missing.join(', ')}`);
  }
}

export function getDbPool(): mysql.Pool {
  if (pool) return pool;
  assertDatabaseConfig();

  const host = process.env.DB_HOST || 'localhost';
  const port = Number(process.env.DB_PORT) || 3306;
  const database = String(process.env.DB_NAME || '').trim();
  const user = String(process.env.DB_USER || '').trim();
  const password = String(process.env.DB_PASSWORD || '').trim();

  pool = mysql.createPool({
    host,
    port,
    database,
    user,
    password,
    waitForConnections: true,
    connectionLimit: 15,
    maxIdle: 10,
    idleTimeout: 60000,
    queueLimit: 0,
    connectTimeout: 4000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    charset: 'utf8mb4'
  });

  // Auto-recover pool if MySQL drops idle connections
  (pool as any).on?.('error', (poolErr: any) => {
    if (isTransientConnectionError(poolErr)) {
      void resetPoolQuietly();
    }
  });

  return pool;
}

export async function query<T = any>(sql: string, params: any[] = []): Promise<T> {
  if (localLoopbackRefusedInPreview && isPreviewOrCloudRun()) {
    throw new Error('Database lokal preview belum tersedia.');
  }
  if (isCircuitOpen()) {
    // Allow automatic half-open probe instead of blocking indefinitely
    circuitOpenUntil = 0;
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const p = getDbPool();
      const [rows] = await p.execute(sql, params);
      consecutiveFailures = 0;
      circuitOpenUntil = 0;
      localLoopbackRefusedInPreview = false;
      return rows as T;
    } catch (err: any) {
      const shouldRetry =
        attempt === 0 &&
        isTransientConnectionError(err) &&
        !(isPreviewOrCloudRun() && isLoopbackDbHost());

      if (shouldRetry) {
        await resetPoolQuietly();
        continue;
      }

      handleConnectionFailure(err);
      throw err;
    }
  }

  throw new Error('Gagal mengeksekusi query database MySQL.');
}

export async function testConnection(): Promise<{ success: boolean; configured: boolean; message: string }> {
  if (!hasDatabaseEnvVars()) {
    return {
      success: false,
      configured: false,
      message: 'Database belum dikonfigurasi: DB_NAME, DB_USER, DB_PASSWORD belum diatur di environment variables.'
    };
  }
  try {
    resetCircuitBreaker();
    const p = getDbPool();
    const connection = await p.getConnection();
    await connection.ping();
    connection.release();
    consecutiveFailures = 0;
    circuitOpenUntil = 0;
    localLoopbackRefusedInPreview = false;
    const host = process.env.DB_HOST || 'localhost';
    const port = Number(process.env.DB_PORT) || 3306;
    return {
      success: true,
      configured: true,
      message: `Connected successfully at ${host}:${port}`
    };
  } catch (err: any) {
    await resetPoolQuietly();
    handleConnectionFailure(err);
    return {
      success: false,
      configured: !localLoopbackRefusedInPreview,
      message: `Database connection unavailable: ${err?.message || err}`
    };
  }
}
