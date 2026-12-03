export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/db'
import { getUserId, unauthorized } from '@/lib/auth'
import { BacktestConfigSchema } from '@/lib/backtest/config'

// Saved backtest setups (per user). Saving under an existing name updates it.

export async function GET() {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  try {
    const setups = await prisma.backtestSetup.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, select: { id: true, name: true, config: true, updatedAt: true } })
    return NextResponse.json(setups)
  } catch (err) {
    console.error('Backtest setups GET error:', err)
    return NextResponse.json({ error: 'Couldn’t load saved setups.' }, { status: 500 })
  }
}

// POST { config } (config.name is the setup name)
export async function POST(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const body = await request.json().catch(() => ({}))
  const parsed = BacktestConfigSchema.safeParse(body?.config)
  if (!parsed.success) return NextResponse.json({ error: 'That setup has invalid fields.' }, { status: 400 })
  const name = parsed.data.name.trim()
  if (!name) return NextResponse.json({ error: 'Give the setup a strategy name first.' }, { status: 400 })
  try {
    if ((await prisma.backtestSetup.count({ where: { userId } })) >= 100 && !(await prisma.backtestSetup.findUnique({ where: { userId_name: { userId, name } } }))) {
      return NextResponse.json({ error: 'You can keep up to 100 saved setups. Delete one first.' }, { status: 400 })
    }
    const config = parsed.data as unknown as Prisma.InputJsonValue
    const setup = await prisma.backtestSetup.upsert({
      where: { userId_name: { userId, name } },
      create: { userId, name, config },
      update: { config },
      select: { id: true, name: true, config: true, updatedAt: true },
    })
    return NextResponse.json(setup)
  } catch (err) {
    console.error('Backtest setups POST error:', err)
    return NextResponse.json({ error: 'Couldn’t save the setup.' }, { status: 500 })
  }
}

// DELETE ?id=
export async function DELETE(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const id = new URL(request.url).searchParams.get('id') || ''
  await prisma.backtestSetup.deleteMany({ where: { id, userId } })
  return NextResponse.json({ success: true })
}
