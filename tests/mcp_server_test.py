#!/usr/bin/env python3
"""
🧪 PRUEBAS DEL MCP SERVER DEL MONITOR

Cubre lo que quedó roto al migrar a Docker: las tools llamaban a PM2 contra un
shim (/bin/true) que devolvía éxito sin hacer nada, y las escrituras a rutas no
montadas se perdían en la capa efímera del contenedor.

No toca Docker ni el bot: el socket y los montajes se inyectan/parchan.

Correr: python3 -m pytest tests/mcp_server_test.py -q
        (o sin pytest: python3 tests/mcp_server_test.py)
"""

import importlib.util
import sys
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

RAIZ = Path(__file__).resolve().parent.parent

# El server se carga por ruta: mcp-server tiene guion, no es importable como módulo.
# Su argparse lee sys.argv al importarse, así que se le presta y se devuelve —
# si no, unittest lo lee después y truena con "unrecognized arguments".
_spec = importlib.util.spec_from_file_location('server_mcp', RAIZ / 'mcp-server' / 'server.py')
srv = importlib.util.module_from_spec(_spec)
_argv_real = sys.argv
sys.argv = ['server.py', '--root', str(RAIZ), '--contenedor', 'bot-de-prueba']
try:
    _spec.loader.exec_module(srv)
finally:
    sys.argv = _argv_real

TZ = ZoneInfo('America/Hermosillo')


def frame(texto: str, tipo: int = 1) -> bytes:
    """Frame como los que emite Docker cuando el contenedor NO es TTY:
    [tipo][0][0][0][tamaño uint32 big-endian][payload]"""
    payload = texto.encode('utf-8')
    return bytes([tipo, 0, 0, 0]) + len(payload).to_bytes(4, 'big') + payload


# ── desmultiplexar ────────────────────────────────────────────────────────────

class TestDesmultiplexar(unittest.TestCase):

    def test_quita_las_cabeceras_de_un_frame(self):
        self.assertEqual(srv.desmultiplexar(frame('❌ Error: algo tronó\n')), '❌ Error: algo tronó\n')

    def test_junta_varios_frames_de_stdout_y_stderr_en_orden(self):
        buf = frame('primera\n', 1) + frame('segunda desde stderr\n', 2) + frame('tercera\n', 1)
        self.assertEqual(srv.desmultiplexar(buf), 'primera\nsegunda desde stderr\ntercera\n')

    def test_no_deja_bytes_de_cabecera_pegados_al_texto(self):
        # El bug que esto previene: sin desmultiplexar la línea arranca con basura
        # binaria y el filtro de errores no la reconoce.
        salida = srv.desmultiplexar(frame('Error: falla de red\n'))
        self.assertTrue(salida.startswith('Error:'), f'arrancó con basura: {salida[:12]!r}')
        self.assertNotIn('\x01', salida)

    def test_stream_crudo_de_contenedor_tty_pasa_tal_cual(self):
        crudo = 'línea normal sin frames\n'.encode('utf-8')
        self.assertEqual(srv.desmultiplexar(crudo), 'línea normal sin frames\n')

    def test_frame_cortado_a_la_mitad_no_revienta(self):
        self.assertEqual(srv.desmultiplexar(frame('línea completa\n') + b'\x01\x00\x00\x00'),
                         'línea completa\n')

    def test_buffer_vacio(self):
        self.assertEqual(srv.desmultiplexar(b''), '')


# ── Horario de servicio ───────────────────────────────────────────────────────

class TestHorarioServicio(unittest.TestCase):

    def test_jueves_a_las_20h_esta_atendiendo(self):
        self.assertTrue(srv.en_horario_servicio(datetime(2026, 7, 16, 20, 0, tzinfo=TZ)))

    def test_jueves_a_las_15h_esta_cerrado(self):
        self.assertFalse(srv.en_horario_servicio(datetime(2026, 7, 16, 15, 0, tzinfo=TZ)))

    def test_lunes_a_las_20h_esta_cerrado(self):
        # Lunes cierra aunque la hora caiga dentro del rango.
        self.assertFalse(srv.en_horario_servicio(datetime(2026, 7, 13, 20, 0, tzinfo=TZ)))

    def test_bordes_del_horario(self):
        self.assertTrue(srv.en_horario_servicio(datetime(2026, 7, 16, 18, 0, tzinfo=TZ)))
        self.assertTrue(srv.en_horario_servicio(datetime(2026, 7, 16, 23, 30, tzinfo=TZ)))
        self.assertTrue(srv.en_horario_servicio(datetime(2026, 7, 16, 23, 59, tzinfo=TZ)))
        self.assertFalse(srv.en_horario_servicio(datetime(2026, 7, 16, 17, 59, tzinfo=TZ)))
        self.assertFalse(srv.en_horario_servicio(datetime(2026, 7, 17, 0, 0, tzinfo=TZ)))


# ── Vallas de escritura ───────────────────────────────────────────────────────

class TestVallas(unittest.TestCase):

    def test_codigo_del_bot_exige_propuesta(self):
        motivo = srv._verificar_escritura(RAIZ / 'src' / 'bot' / 'index.js')
        self.assertIsNotNone(motivo)
        self.assertIn('PROPUESTA_CAMBIO', motivo)

    def test_el_prompt_del_bot_exige_propuesta(self):
        motivo = srv._verificar_escritura(RAIZ / 'datos' / 'instrucciones.txt')
        self.assertIsNotNone(motivo)
        self.assertIn('PROPUESTA_CAMBIO', motivo)

    def test_el_propio_monitor_exige_propuesta(self):
        motivo = srv._verificar_escritura(RAIZ / 'monitor' / 'agente_monitor.js')
        self.assertIsNotNone(motivo)
        self.assertIn('PROPUESTA_CAMBIO', motivo)

    def test_ruta_no_montada_se_niega_en_vez_de_escribir_al_vacio(self):
        # Sin binds, todo cae en '/' = capa efímera: se perdería en el rebuild.
        with mock.patch.object(srv, '_montajes', return_value={'/': True}):
            motivo = srv._verificar_escritura(RAIZ / 'datos' / 'clientes' / 'x.txt')
        self.assertIsNotNone(motivo)
        self.assertIn('efímera', motivo)

    def test_ruta_montada_de_solo_lectura_se_niega(self):
        with mock.patch.object(srv, '_montajes',
                               return_value={'/': True, str(RAIZ / 'datos'): False}):
            motivo = srv._verificar_escritura(RAIZ / 'datos' / 'clientes' / 'x.txt')
        self.assertIsNotNone(motivo)
        self.assertIn('solo lectura', motivo)

    def test_ruta_de_datos_montada_rw_si_deja_escribir(self):
        with mock.patch.object(srv, '_montajes',
                               return_value={'/': True, str(RAIZ / 'datos'): True}):
            self.assertIsNone(srv._verificar_escritura(RAIZ / 'datos' / 'clientes' / 'x.txt'))

    def test_gana_el_montaje_mas_especifico(self):
        montajes = {'/': True, '/app': False, '/app/datos': True}
        with mock.patch.object(srv, '_montajes', return_value=montajes):
            punto, rw = srv._punto_montaje(Path('/app/datos/clientes/x.txt'))
        self.assertEqual(punto, '/app/datos')
        self.assertTrue(rw)


# ── view_logs ─────────────────────────────────────────────────────────────────

class TestViewLogs(unittest.TestCase):

    def test_devuelve_los_logs_desmultiplexados(self):
        with mock.patch.object(srv, '_docker', return_value=(200, frame('❌ Error: X\nBot: hola\n'))):
            salida = srv.view_logs(lines=10)
        self.assertIn('❌ Error: X', salida)
        self.assertIn('Bot: hola', salida)

    def test_el_filtro_deja_solo_lo_que_coincide(self):
        buf = frame('❌ Error: X\nBot: hola\nTypeError: Y\n')
        with mock.patch.object(srv, '_docker', return_value=(200, buf)):
            salida = srv.view_logs(lines=10, filtro='error')
        self.assertIn('❌ Error: X', salida)
        self.assertIn('TypeError: Y', salida)
        self.assertNotIn('Bot: hola', salida)

    def test_si_docker_falla_lo_dice_en_vez_de_fingir_que_no_hay_logs(self):
        # El bug viejo: pm2 → /bin/true → exit 0 sin salida → "(no logs)" → el
        # agente concluía que no había errores.
        with mock.patch.object(srv, '_docker', side_effect=OSError('socket no disponible')):
            salida = srv.view_logs()
        self.assertTrue(salida.startswith('ERROR:'), salida)
        self.assertIn('socket no disponible', salida)

    def test_status_no_200_es_error_explicito(self):
        with mock.patch.object(srv, '_docker', return_value=(404, b'no such container')):
            salida = srv.view_logs()
        self.assertTrue(salida.startswith('ERROR:'), salida)
        self.assertIn('404', salida)

    def test_sin_logs_lo_dice_sin_afirmar_que_todo_esta_bien(self):
        with mock.patch.object(srv, '_docker', return_value=(200, b'')):
            salida = srv.view_logs(lines=10)
        self.assertIn('sin líneas', salida)


# ── restart_bot ───────────────────────────────────────────────────────────────

class TestRestartBot(unittest.TestCase):

    def _fuera_de_horario(self):
        return mock.patch.object(srv, 'en_horario_servicio', return_value=False)

    def test_exige_motivo(self):
        salida = srv.restart_bot(motivo='')
        self.assertTrue(salida.startswith('ERROR:'), salida)
        self.assertIn('motivo', salida)

    def test_en_horario_de_servicio_se_niega(self):
        with mock.patch.object(srv, 'en_horario_servicio', return_value=True):
            salida = srv.restart_bot(motivo='se ve raro')
        self.assertTrue(salida.startswith('ERROR:'), salida)
        self.assertIn('forzar=True', salida)

    def test_en_horario_con_forzar_si_reinicia(self):
        with mock.patch.object(srv, 'en_horario_servicio', return_value=True), \
             mock.patch.object(srv, '_estado_bot', side_effect=[('A', True), ('B', True)]), \
             mock.patch.object(srv, '_docker', return_value=(204, b'')):
            salida = srv.restart_bot(motivo='WhatsApp desconectado', forzar=True)
        self.assertIn('✅', salida)
        self.assertIn('WhatsApp desconectado', salida)

    def test_reinicio_sano_reporta_el_nuevo_startedat(self):
        with self._fuera_de_horario(), \
             mock.patch.object(srv, '_estado_bot', side_effect=[('A', True), ('B', True)]), \
             mock.patch.object(srv, '_docker', return_value=(204, b'')):
            salida = srv.restart_bot(motivo='limpieza nocturna')
        self.assertIn('✅', salida)
        self.assertIn('B', salida)

    def test_si_startedat_no_cambia_lo_reporta_como_fallo(self):
        # Exactamente el bug de /bin/true: "éxito" sin reinicio real.
        with self._fuera_de_horario(), \
             mock.patch.object(srv, '_estado_bot', side_effect=[('A', True), ('A', True)]), \
             mock.patch.object(srv, '_docker', return_value=(204, b'')):
            salida = srv.restart_bot(motivo='prueba')
        self.assertTrue(salida.startswith('ERROR:'), salida)
        self.assertIn('NO reinició', salida)

    def test_si_no_vuelve_a_correr_avisa_en_rojo(self):
        with self._fuera_de_horario(), \
             mock.patch.object(srv, '_estado_bot', side_effect=[('A', True), ('B', False)]), \
             mock.patch.object(srv, '_docker', return_value=(204, b'')):
            salida = srv.restart_bot(motivo='prueba')
        self.assertIn('🔴', salida)
        self.assertIn('NO está corriendo', salida)

    def test_si_docker_rechaza_el_reinicio_es_error(self):
        with self._fuera_de_horario(), \
             mock.patch.object(srv, '_estado_bot', return_value=('A', True)), \
             mock.patch.object(srv, '_docker', return_value=(409, b'conflict')):
            salida = srv.restart_bot(motivo='prueba')
        self.assertTrue(salida.startswith('ERROR:'), salida)
        self.assertIn('409', salida)


# ── run_tests / run_command ───────────────────────────────────────────────────

class TestRunTests(unittest.TestCase):

    def test_sin_tests_montados_falla_fuerte(self):
        with mock.patch.object(Path, 'is_dir', return_value=False):
            salida = srv.run_tests()
        self.assertTrue(salida.startswith('ERROR:'), salida)
        self.assertIn('no asumas que las pruebas pasan', salida)

    def test_pruebas_que_fallan_no_se_reportan_como_exito(self):
        falso = mock.Mock(returncode=1, stdout='1 failing', stderr='')
        with mock.patch.object(Path, 'is_dir', return_value=True), \
             mock.patch.object(srv.subprocess, 'run', return_value=falso):
            salida = srv.run_tests()
        self.assertIn('🔴 FALLARON', salida)
        self.assertIn('exit 1', salida)

    def test_pruebas_que_pasan(self):
        falso = mock.Mock(returncode=0, stdout='10 passing', stderr='')
        with mock.patch.object(Path, 'is_dir', return_value=True), \
             mock.patch.object(srv.subprocess, 'run', return_value=falso):
            self.assertIn('✅ PASARON', srv.run_tests())


class TestRunCommand(unittest.TestCase):

    def test_un_comando_que_falla_se_reporta_como_error(self):
        salida = srv.run_command('exit 3')
        self.assertTrue(salida.startswith('ERROR:'), salida)
        self.assertIn('código 3', salida)

    def test_un_comando_que_pasa_devuelve_su_salida(self):
        self.assertEqual(srv.run_command('echo hola'), 'hola')


if __name__ == '__main__':
    unittest.main(verbosity=2)
