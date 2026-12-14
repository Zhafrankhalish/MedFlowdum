import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  __wmsSqlitePragmasPromise?: Promise<void>
}

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({ log: ['error'] })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

export function ensureSqlitePragmas(): Promise<void> {
  if (!globalForPrisma.__wmsSqlitePragmasPromise) {
    globalForPrisma.__wmsSqlitePragmasPromise = (async () => {
      try {
        await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;')
        await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 5000;')
        await prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;')
        await prisma.$queryRawUnsafe('PRAGMA temp_store = MEMORY;')
      } catch {
        // Non-fatal fallback (e.g. if database provider is switched to PostgreSQL)
      }
    })()
  }
  return globalForPrisma.__wmsSqlitePragmasPromise
}

void ensureSqlitePragmas()
