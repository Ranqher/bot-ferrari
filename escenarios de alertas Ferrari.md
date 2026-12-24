# Fuente de datos de las alertas

API-Football aporta minuto, marcador, estadísticas y, cuando están disponibles, cuotas en vivo de ganador del partido. Los umbrales de cuota se aplican por objetivo solo si su cuota es válida; si falta, la alerta se evalúa con las demás condiciones y se envía sin cuota. No se usan cuotas prematch ni avisos alternativos de Magic Markets. Magic Markets se usa para la Escalera, que puede mostrar datos de partido ya guardados sin consultar API-Football.

=========================================
🏎️ Escenario 0
=========================================

--- ESCENARIO 0 A
- Alerta: Ferrari Local Nivel 1
- Rango de minutos: 0 a 70
- Marcador del Ferrari: cualquiera
- Mercado a vigilar: Gana directo Ferrari
- Rango de cuota en vivo de API-Football (si está disponible): Ferrari >= 2,5
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: No es importante
  * Córners del Ferrari: No es importante
  * Posesión del Ferrari: No se exige
  * Diferencia de remates vs Rival: No es importante
  * Tarjetas rojas: Ferrari 0 rojas
  * Goles esperados xG: No es importante
  * Condicion de otras alertas: No alertar si Escenario 1 A y 2A ya tiene operacion abierta o cerrada.

--- ESCENARIO 0 B
- Alerta: Ferrari Local Nivel 1
- Rango de minutos: 0 a 70
- Marcador del Ferrari: cualquiera
- Mercado a vigilar: Gana directo Underdog
- Rango de cuota en vivo de API-Football (si está disponible): Underdog <= 1,66
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: No es importante
  * Córners del Ferrari: No es importante
  * Posesión del Ferrari: No se exige
  * Diferencia de remates vs Rival: No es importante
  * Tarjetas rojas: Ferrari 0 rojas
  * Goles esperados xG: No es importante
  * Condicion de otras alertas: No alertar si Escenario 1 B y 2 B ya tiene operacion abierta o cerrada.

=========================================
🏎️ Escenario 1
=========================================

--- ESCENARIO 1 A
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 35 a 64
- Marcador del Ferrari: Empate (0-0 / 1-1 / 2-2 / 3-3...)
- Mercado a vigilar: Gana directo Ferrari
- Rango de cuota en vivo de API-Football (si está disponible): Ferrari >= 2,2
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: ≥4 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥3
  * Posesión del Ferrari: >= 60%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,00 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 2 A ya tiene operacion abierta o cerrada.

  --- ESCENARIO 1 A
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 65 a 74
- Marcador del Ferrari: Empate (0-0 / 1-1 / 2-2 / 3-3...)
- Mercado a vigilar: Gana directo Ferrari
- Rango de cuota en vivo de API-Football (si está disponible): Ferrari >= 2,2
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: ≥5 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥4
  * Posesión del Ferrari: >= 63%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,25 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 2 A ya tiene operacion abierta o cerrada.

  --- ESCENARIO 1 A
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 75 a 88
- Marcador del Ferrari: Empate (0-0 / 1-1 / 2-2 / 3-3...)
- Mercado a vigilar: Gana directo Ferrari
- Rango de cuota en vivo de API-Football (si está disponible): Ferrari >= 2,2
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: ≥6 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥5
  * Posesión del Ferrari: >= 65%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,50 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 2 A ya tiene operacion abierta o cerrada.

--- ESCENARIO 1 B
- Alerta: Ferrari Local Nivel 1
- Rango de minutos: 35 a 64
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Underdog
- Rango de cuota en vivo de API-Football (si está disponible): Underdog <= 1,66
- Estadísticas mínimas requeridas:
 * Remates a puerta del Ferrari: ≥4 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥3
  * Posesión del Ferrari: >= 60%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,00 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: Alertar si Escenario 1 A tiene operacion abierta o cerrada.

  --- ESCENARIO 1 B
- Alerta: Ferrari Local Nivel 1
- Rango de minutos: 65 a 74
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Underdog
- Rango de cuota en vivo de API-Football (si está disponible): Underdog <= 1,66
- Estadísticas mínimas requeridas:
 * Remates a puerta del Ferrari: ≥5 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥4
  * Posesión del Ferrari: >= 63%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,25 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: Alertar si Escenario 1 A tiene operacion abierta o cerrada.

   --- ESCENARIO 1 B
- Alerta: Ferrari Local Nivel 1
- Rango de minutos: 75 a 88
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Underdog
- Rango de cuota en vivo de API-Football (si está disponible): Underdog <= 1,66
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: ≥6 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥5
  * Posesión del Ferrari: >= 65%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,50 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: Alertar si Escenario 1 A tiene operacion abierta o cerrada.

=========================================
🏎️ Escenario 2
=========================================

--- ESCENARIO 2 A
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 35 a 64
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Ferrari
- Rango de cuota en vivo de API-Football (si está disponible): Ferrari >= 3,2
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: ≥4 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥3
  * Posesión del Ferrari: >= 60%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,00 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 1 A ya tiene operacion abierta o cerrada.

   --- ESCENARIO 2 A
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 65 a 74
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Ferrari
- Rango de cuota en vivo de API-Football (si está disponible): Ferrari >= 3,2
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: ≥5 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥4
  * Posesión del Ferrari: >= 63%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,25 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 1 A ya tiene operacion abierta o cerrada.

--- ESCENARIO 2 A
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 75 a 88
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Ferrari
- Rango de cuota en vivo de API-Football (si está disponible): Ferrari >= 3,2
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: ≥6 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥5
  * Posesión del Ferrari: >= 65%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,50 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 1 A ya tiene operacion abierta o cerrada.

--- ESCENARIO 2 B
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 35 a 64
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Underdog
- Rango de cuota en vivo de API-Football (si está disponible): Underdog <= 1,66
- Estadísticas mínimas requeridas:
 * Remates a puerta del Ferrari: ≥4 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥3
  * Posesión del Ferrari: >= 60%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,00 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 1 B ya tiene operacion abierta o cerrada.

  --- ESCENARIO 2 B
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 65 a 74
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Underdog
- Rango de cuota en vivo de API-Football (si está disponible): Underdog <= 1,66
- Estadísticas mínimas requeridas:
 * Remates a puerta del Ferrari: ≥5 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥4
  * Posesión del Ferrari: >= 63%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,25 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 1 B ya tiene operacion abierta o cerrada.

    --- ESCENARIO 2 B
- Alerta: Ferrari Local o Visitante Nivel 1 y Nivel 2/3
- Rango de minutos: 75 a 88
- Marcador del Ferrari: Ferrari pierde por 1 o 2 (0-1 / 0-2 / 1-2 / 1-3 / 2-3 / 2-4...)
- Mercado a vigilar: Gana directo Underdog
- Rango de cuota en vivo de API-Football (si está disponible): Underdog <= 1,66
- Estadísticas mínimas requeridas:
  * Remates a puerta del Ferrari: ≥6 (suma +1 por cada gol propio del Ferrari a partir del 2.º gol anotado)
  * Córners del Ferrari: ≥5
  * Posesión del Ferrari: >= 65%
  * Diferencia de remates vs Rival: 2x
  * Tarjetas rojas del Ferrari: 0 rojas
  * Goles esperados xG del Ferrari: 1,50 (suma automáticamente por cada gol anotado +0.35 al xG mínimo exigido (+0.75 si el gol fue de penal) para evitar el 'xG fantasma').
  * Condicion de otras alertas: No alertar si Escenario 1 B ya tiene operacion abierta o cerrada.