import { prisma } from '@/lib/prisma'
import { route } from '@/server/handler'
import { noContent } from '@/server/http'

// 客户端每分钟报到一次。同一用户的多个标签页合并写入，心跳不改变编辑版本。
export const POST = route({ requireAccount: false }, async ({ session }) => {
  const now = new Date()
  await prisma.user.updateMany({
    where: {
      id: session.userId, isActive: true,
      OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - 30_000) } }],
    },
    data: { lastSeenAt: now },
  })
  return noContent()
})
