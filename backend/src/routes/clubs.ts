import { Router } from 'express'
import { PrismaClient } from '@prisma/client'
import { handleListClubs, handleGetClub } from '../controllers/clubsController.js'
import { clubWindows } from '../transfers/pages.js'

const router = Router()
const prisma = new PrismaClient()

router.get('/', handleListClubs)
router.get('/:id', handleGetClub)

// GET /clubs/:id/transfers?since=YYYY-MM-DD — arrivals and departures grouped by window, newest first
router.get('/:id/transfers', async (req, res) => {
  const clubId = parseInt(req.params.id, 10)
  if (isNaN(clubId)) { res.status(400).json({ error: 'Invalid club id' }); return }
  const since = typeof req.query.since === 'string' ? new Date(req.query.since) : undefined
  if (since && isNaN(since.getTime())) { res.status(400).json({ error: 'Invalid since date' }); return }
  res.json(await clubWindows(prisma, clubId, since))
})

export default router
