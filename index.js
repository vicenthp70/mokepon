const express = require("express")
const cors = require("cors")

const app = express()

app.use(express.static(require('path').join(__dirname, 'public')))
app.use(cors())
app.use(express.json())

// Estado de jugadores: en TiDB (MySQL) si están las variables de entorno,
// para que el multijugador funcione entre instancias serverless.
// Sin variables (desarrollo local), se usa memoria como antes.
const usaTiDB = Boolean(
  process.env.TIDB_HOST &&
  process.env.TIDB_USER &&
  process.env.TIDB_PASSWORD &&
  process.env.TIDB_DATABASE
)

let pool = null
let tablaLista = null

function obtenerPool() {
  if (!pool) {
    const mysql = require("mysql2/promise")
    pool = mysql.createPool({
      host: process.env.TIDB_HOST,
      port: Number(process.env.TIDB_PORT || 4000),
      user: process.env.TIDB_USER,
      password: process.env.TIDB_PASSWORD,
      database: process.env.TIDB_DATABASE,
      waitForConnections: true,
      connectionLimit: 5,
      ssl: {
        minVersion: "TLSv1.2",
        rejectUnauthorized: true
      }
    })
  }
  return pool
}

function asegurarTabla() {
  if (!tablaLista) {
    tablaLista = obtenerPool().query(
      `CREATE TABLE IF NOT EXISTS jugadores_mokepon (
        id VARCHAR(64) PRIMARY KEY,
        mokepon VARCHAR(64),
        x INT,
        y INT,
        ataques TEXT,
        actualizado TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )`
    )
  }
  return tablaLista
}

const jugadores = []

class Jugador {
  constructor(id) {
    this.id = id
  }

  asignarMokepon(mokepon) {
    this.mokepon = mokepon
  }

  actualizarPosicion(x, y) {
    this.x = x
    this.y = y
  }

  asignarAtaques(ataques) {
    this.ataques = ataques
  }
}

class Mokepon {
  constructor(nombre) {
    this.nombre = nombre
  }
}

app.get("/unirse", async (req, res) => {
  try {
    const id = `${Math.random()}`

    if (usaTiDB) {
      await asegurarTabla()
      await obtenerPool().query(
        "DELETE FROM jugadores_mokepon WHERE actualizado < NOW() - INTERVAL 10 MINUTE"
      )
      await obtenerPool().query(
        "INSERT INTO jugadores_mokepon (id) VALUES (?)",
        [id]
      )
    } else {
      jugadores.push(new Jugador(id))
    }

    res.setHeader("Access-Control-Allow-Origin", "*")
    res.send(id)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: "No se pudo unir al juego" })
  }
})

app.post("/mokepon/:jugadorId", async (req, res) => {
  try {
    const jugadorId = req.params.jugadorId || ""
    const nombre = req.body.mokepon || ""

    if (usaTiDB) {
      await asegurarTabla()
      await obtenerPool().query(
        "UPDATE jugadores_mokepon SET mokepon = ? WHERE id = ?",
        [nombre, jugadorId]
      )
    } else {
      const jugadorIndex = jugadores.findIndex((jugador) => jugadorId === jugador.id)
      if (jugadorIndex >= 0) {
        jugadores[jugadorIndex].asignarMokepon(new Mokepon(nombre))
      }
    }

    res.end()
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: "No se pudo asignar el mokepon" })
  }
})

app.post("/mokepon/:jugadorId/posicion", async (req, res) => {
  try {
    const jugadorId = req.params.jugadorId || ""
    const x = req.body.x || 0
    const y = req.body.y || 0

    let enemigos

    if (usaTiDB) {
      await asegurarTabla()
      await obtenerPool().query(
        "UPDATE jugadores_mokepon SET x = ?, y = ? WHERE id = ?",
        [x, y, jugadorId]
      )
      const [filas] = await obtenerPool().query(
        "SELECT id, mokepon, x, y, ataques FROM jugadores_mokepon WHERE id <> ?",
        [jugadorId]
      )
      enemigos = filas.map((fila) => {
        const enemigo = {
          id: fila.id,
          mokepon: new Mokepon(fila.mokepon),
          x: fila.x,
          y: fila.y
        }
        if (fila.ataques) {
          enemigo.ataques = JSON.parse(fila.ataques)
        }
        return enemigo
      })
    } else {
      const jugadorIndex = jugadores.findIndex((jugador) => jugadorId === jugador.id)
      if (jugadorIndex >= 0) {
        jugadores[jugadorIndex].actualizarPosicion(x, y)
      }
      enemigos = jugadores.filter((jugador) => jugadorId !== jugador.id)
    }

    res.send({
      enemigos
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: "No se pudo actualizar la posición" })
  }
})

app.post("/mokepon/:jugadorId/ataques", async (req, res) => {
  try {
    const jugadorId = req.params.jugadorId || ""
    const ataques = req.body.ataques || []

    if (usaTiDB) {
      await asegurarTabla()
      await obtenerPool().query(
        "UPDATE jugadores_mokepon SET ataques = ? WHERE id = ?",
        [JSON.stringify(ataques), jugadorId]
      )
    } else {
      const jugadorIndex = jugadores.findIndex((jugador) => jugadorId === jugador.id)
      if (jugadorIndex >= 0) {
        jugadores[jugadorIndex].asignarAtaques(ataques)
      }
    }

    res.end()
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: "No se pudieron guardar los ataques" })
  }
})

app.get("/mokepon/:jugadorId/ataques", async (req, res) => {
  try {
    const jugadorId = req.params.jugadorId || ""
    let ataques = []

    if (usaTiDB) {
      await asegurarTabla()
      const [filas] = await obtenerPool().query(
        "SELECT ataques FROM jugadores_mokepon WHERE id = ?",
        [jugadorId]
      )
      if (filas.length > 0 && filas[0].ataques) {
        ataques = JSON.parse(filas[0].ataques)
      }
    } else {
      const jugador = jugadores.find((jugador) => jugador.id === jugadorId)
      ataques = (jugador && jugador.ataques) || []
    }

    res.send({
      ataques
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: "No se pudieron obtener los ataques" })
  }
})

if (require.main === module) {
  app.listen(process.env.PORT || 8080, () => {
    console.log("Servidor funcionando")
  })
}

module.exports = app
