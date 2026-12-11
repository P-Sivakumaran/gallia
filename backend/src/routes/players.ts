import { Router } from 'express'
import { PrismaClient } from '@prisma/client'
import { handleGetPlayer, handleSearchPlayers } from '../controllers/playersController.js'
import { listPlayerAgents } from '../agents/agentLinks.js'
import { playerContracts, playerTransfers } from '../transfers/pages.js'

const router = Router()

router.get('/search', handleSearchPlayers)
router.get('/:id', handleGetPlayer)

const prisma = new PrismaClient()

// GET /players/:id/agents — cited agent links (admin-entered from news articles; every link shows its sources)
router.get('/:id/agents', async (req, res) => {
  const playerId = parseInt(req.params.id, 10)
  if (isNaN(playerId)) { res.status(400).json({ error: 'Invalid player id' }); return }
  res.json(await listPlayerAgents(prisma, playerId))
})

// GET /players/:id/transfers — transfer timeline, newest first, each move with its citations
router.get('/:id/transfers', async (req, res) => {
  const playerId = parseInt(req.params.id, 10)
  if (isNaN(playerId)) { res.status(400).json({ error: 'Invalid player id' }); return }
  res.json(await playerTransfers(prisma, playerId))
})

// GET /players/:id/contracts — contract history, current first; superseded rows are extensions replaced
router.get('/:id/contracts', async (req, res) => {
  const playerId = parseInt(req.params.id, 10)
  if (isNaN(playerId)) { res.status(400).json({ error: 'Invalid player id' }); return }
  res.json(await playerContracts(prisma, playerId))
})

export default router
