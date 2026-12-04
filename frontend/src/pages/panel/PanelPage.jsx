import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Cargando from '../../components/ui/Cargando.jsx';
import Mensaje from '../../components/ui/Mensaje.jsx';

const UMBRAL_SEG = 300; // 5 minutos (RF-06)
const TIPO_TEXTO = { carro: 'Carro', moto: 'Moto', camion: 'Camión' };

function formatoTiempo(seg) {
  const negativo = seg < 0;
  const s = Math.abs(seg);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${negativo ? '-' : ''}${mm}:${ss}`;
}

// Solo aplica a órdenes en proceso. Usa la hora (corregida) del servidor.
function calcular(o, ahoraMs) {
  const asignado = o.tiempo_asignado_min * 60;
  const transcurrido = Math.floor((ahoraMs - new Date(o.hora_inicio).getTime()) / 1000);
  const restante = asignado - transcurrido;
  const estadoTiempo =
    restante <= 0 ? 'retrasada' : restante <= UMBRAL_SEG ? 'por_vencer' : 'a_tiempo';
  return { restante, estadoTiempo };
}

const COLOR = {
  a_tiempo: 'var(--estado-a-tiempo)',
  por_vencer: 'var(--estado-por-vencer)',
  retrasada: 'var(--estado-retrasada)',
  pendiente: 'var(--bs-secondary)',
};

const ETIQUETA = {
  a_tiempo: 'A tiempo',
  por_vencer: 'Por vencer',
  retrasada: 'Retrasada',
  pendiente: 'Pendiente',
};

/* ---------- Tarjeta horizontal de una orden ---------- */

function TarjetaOrden({ o, esMia, procesando, onIniciar, onFinalizar }) {
  const enProceso = o.estado === 'en_proceso';
  const clave = enProceso ? o.estadoTiempo : 'pendiente';
  const color = COLOR[clave];
  const hayBoton = esMia && (o.estado === 'pendiente' || enProceso);

  return (
    <div className="card mb-3" style={{ borderLeft: `8px solid ${color}` }}>
      <div className="card-body">
        <div className="row g-3 align-items-center">
          {/* Vehículo y estado */}
          <div className="col-12 col-sm-6 col-md-3">
            <div className="h4 mb-0">{o.vehiculo.placa}</div>
            <div className="text-muted small mb-2">{TIPO_TEXTO[o.vehiculo.tipo_vehiculo]}</div>
            <span
              className="badge"
              style={{
                backgroundColor: color,
                color: clave === 'por_vencer' ? '#000' : '#fff',
              }}
            >
              {ETIQUETA[clave]}
            </span>
          </div>

          {/* Tiempo */}
          <div className="col-12 col-sm-6 col-md-3">
            {enProceso ? (
              <>
                <div className="text-muted small">
                  {o.restante <= 0 ? 'Tiempo excedido' : 'Tiempo restante'}
                </div>
                <div className="display-6 fw-bold lh-1" style={{ color }}>
                  {formatoTiempo(o.restante)}
                </div>
                <div className="text-muted small mt-1">Asignado: {o.tiempo_asignado_min} min</div>
              </>
            ) : (
              <>
                <div className="text-muted small">Tiempo asignado</div>
                <div className="display-6 fw-bold lh-1">{o.tiempo_asignado_min} min</div>
                <div className="text-muted small mt-1">Aún no iniciada</div>
              </>
            )}
          </div>

          {/* Datos del servicio */}
          <div className="col-12 col-md">
            <div>{o.descripcion}</div>
            <div className="text-muted small mt-2">
              <strong>Cliente:</strong> {o.cliente.nombre} {o.cliente.apellido}
              <br />
              <strong>Mecánico:</strong> {o.mecanico.nombre} {o.mecanico.apellido}
              {esMia && <span className="badge bg-primary ms-2">Mi orden</span>}
            </div>
          </div>

          {/* Acción (solo el mecánico asignado) */}
          {hayBoton && (
            <div className="col-12 col-md-auto">
              {o.estado === 'pendiente' ? (
                <button
                  className="btn btn-primary w-100"
                  disabled={procesando}
                  onClick={onIniciar}
                >
                  {procesando ? 'Iniciando...' : 'Iniciar servicio'}
                </button>
              ) : (
                <button
                  className="btn btn-success w-100"
                  disabled={procesando}
                  onClick={onFinalizar}
                >
                  {procesando ? 'Finalizando...' : 'Finalizar servicio'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Página ---------- */

export default function PanelPage() {
  const { usuario: yo } = useAuth();
  const queryClient = useQueryClient();
  const [aviso, setAviso] = useState(null);
  const mostrar = (tipo, texto) => setAviso({ tipo, texto, id: Date.now() });

  // Polling cada 10 s (RF-03)
  const { data, isLoading, error } = useQuery({
    queryKey: ['panel'],
    queryFn: () => api.get('/ordenes/panel'),
    refetchInterval: 10000,
  });

  // Diferencia entre el reloj del servidor y el de este equipo
  const offset = useMemo(
    () => (data ? new Date(data.ahora).getTime() - Date.now() : 0),
    [data]
  );

  // Reloj que avanza cada segundo
  const [reloj, setReloj] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setReloj(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ahoraMs = reloj + offset;

  const esMia = (o) => yo.rol === 'mecanico' && o.mecanico.id_usuario === yo.id_usuario;

  // En proceso: con tiempo restante, de menor a mayor
  const enProceso = useMemo(() => {
    if (!data) return [];
    return data.ordenes
      .filter((o) => o.estado === 'en_proceso' && o.hora_inicio)
      .map((o) => ({ ...o, ...calcular(o, ahoraMs) }))
      .sort((a, b) => a.restante - b.restante);
  }, [data, ahoraMs]);

  // Pendientes: sin tiempo restante; las del mecánico primero
  const pendientes = useMemo(() => {
    if (!data) return [];
    const lista = data.ordenes.filter((o) => o.estado === 'pendiente');
    return [...lista].sort((a, b) => Number(esMia(b)) - Number(esMia(a)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, yo]);

  const retrasadas = enProceso.filter((o) => o.estadoTiempo === 'retrasada');
  const porVencer = enProceso.filter((o) => o.estadoTiempo === 'por_vencer');

  const accion = useMutation({
    mutationFn: ({ id, tipo }) => api.post(`/ordenes/${id}/${tipo}`),
    onSuccess: (_r, { tipo }) => {
      mostrar('success', tipo === 'iniciar' ? 'Orden iniciada' : 'Orden finalizada');
      queryClient.invalidateQueries({ queryKey: ['panel'] });
    },
    onError: (e) => {
      mostrar('danger', e.message);
      queryClient.invalidateQueries({ queryKey: ['panel'] });
    },
  });

  function finalizar(o) {
    if (window.confirm(`¿Finalizar la orden del vehículo ${o.vehiculo.placa}?`)) {
      accion.mutate({ id: o.id_orden_servicio, tipo: 'finalizar' });
    }
  }

  const etiquetaOrden = (o) =>
    `${o.vehiculo.placa} (${o.mecanico.nombre} ${o.mecanico.apellido}, ${o.descripcion})`;

  const tarjeta = (o) => (
    <TarjetaOrden
      key={o.id_orden_servicio}
      o={o}
      esMia={esMia(o)}
      procesando={accion.isPending && accion.variables?.id === o.id_orden_servicio}
      onIniciar={() => accion.mutate({ id: o.id_orden_servicio, tipo: 'iniciar' })}
      onFinalizar={() => finalizar(o)}
    />
  );

  return (
    <>
      <PageHeader
        titulo="Panel de servicios"
        subtitulo="Órdenes de tu sede, de menor a mayor tiempo restante"
      />

      {/* Alertas permanentes (RF-06): no desaparecen solas */}
      {retrasadas.length > 0 && (
        <Mensaje tipo="danger" duracion={0}>
          <strong>Tiempo agotado:</strong> {retrasadas.map(etiquetaOrden).join(' · ')}
        </Mensaje>
      )}
      {porVencer.length > 0 && (
        <Mensaje tipo="warning" duracion={0}>
          <strong>Por vencer (5 min o menos):</strong> {porVencer.map(etiquetaOrden).join(' · ')}
        </Mensaje>
      )}

      {aviso && (
        <Mensaje key={aviso.id} tipo={aviso.tipo}>
          {aviso.texto}
        </Mensaje>
      )}
      <Mensaje tipo="danger">{error?.message}</Mensaje>
      {isLoading && <Cargando />}

      {data && (
        <>
          <h5 className="mb-3">
            En proceso <span className="badge bg-secondary">{enProceso.length}</span>
          </h5>
          {enProceso.length === 0 ? (
            <div className="alert alert-secondary">No hay órdenes en proceso en tu sede.</div>
          ) : (
            enProceso.map(tarjeta)
          )}

          <h5 className="mt-4 mb-3">
            Pendientes <span className="badge bg-secondary">{pendientes.length}</span>
          </h5>
          {pendientes.length === 0 ? (
            <div className="alert alert-secondary">No hay órdenes pendientes en tu sede.</div>
          ) : (
            pendientes.map(tarjeta)
          )}
        </>
      )}
    </>
  );
}