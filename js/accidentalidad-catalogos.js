// Catálogos de la norma para la caracterización del accidente.
//
// Salen del libro que ya usa SST ("Indicadores SGSST", hoja TABLAS DE DATOS),
// que a su vez los toma de la norma. Se copian acá tal cual, con su número
// entre paréntesis, por una razón concreta: si el ERP usa otras palabras, lo
// que se registre no se va a poder cruzar con lo que SST reporta afuera, y
// entonces hay dos verdades.
//
// Son listas para AYUDAR a escribir (van en un <datalist>), no una
// restricción: el campo acepta cualquier texto. Un check que rechazara lo que
// no esté en la lista haría fallar el cargue del archivo histórico por una
// tilde, y ahí el dato se perdería en vez de entrar — que es justo lo que no
// se quiere.

const AC_TIPOS_ACCIDENTE = [
  '(1) CAÍDA DE PERSONAS',
  '(2) CAÍDA DE OBJETOS',
  '(3) PISADAS, CHOQUES O GOLPES',
  '(4) ATRAPAMIENTOS',
  '(5) SOBREESFUERZO, ESFUERZO EXCESIVO O FALSO MOVIMIENTO',
  '(6) EXPOSICIÓN O CONTACTO CON TEMPERATURA EXTREMA',
  '(7) EXPOSICIÓN O CONTACTO CON LA ELECTRICIDAD',
  '(8) EXPOSICIÓN O CONTACTO CON SUSTANCIAS NOCIVAS, RADIACIONES O SALPICADURAS',
  'CONTACTO CON ELEMENTOS CORTOPUNZANTES',
  '(9) OTRO. (Especifique)',
];

const AC_TIPOS_LESION = [
  '(10) FRACTURA',
  '(20) LUXACIÓN',
  '(25) TORCEDURA, ESGUINCE, DESGARRO MUSCULAR, HERNIA O LACERACIÓN DE MÚSCULO O TENDÓN SIN HERIDA',
  '(30) CONMOCIÓN O TRAUMA INTERNO',
  '(40) AMPUTACIÓN O ENUCLEACIÓN (Exclusión o pérdida del ojo)',
  '(41) HERIDA',
  '(50) TRAUMA SUPERFICIAL (Incluye rasguño, punción o pinchazo y lesión en ojo por cuerpo extraño)',
  '(55) GOLPE, CONTUSIÓN O APLASTAMIENTO',
  '(60) QUEMADURA',
  '(70) ENVENENAMIENTO O INTOXICACIÓN AGUDA O ALERGIA',
  '(80) EFECTO DEL TIEMPO, DEL CLIMA U OTRO RELACIONADO CON EL AMBIENTE',
  '(81) ASFIXIA',
  '(82) EFECTO DE LA ELECTRICIDAD',
  '(83) EFECTO NOCIVO DE LA RADIACIÓN',
  '(90) LESIONES MÚLTIPLES',
  '(99) OTRO. (Especifique)',
  'NO APLICA',
];

const AC_AGENTES = [
  '(1) MÁQUINAS Y/O EQUIPOS',
  '(2) MEDIOS DE TRANSPORTE',
  '(3) APARATOS',
  '(3.36) HERRAMIENTAS, IMPLEMENTOS O UTENSILIOS',
  '(4) MATERIALES O SUSTANCIAS',
  '(4.4) RADIACIONES',
  '(5) AMBIENTE DE TRABAJO (Incluye superficies de tránsito y de trabajo, muebles, tejados, en el exterior, interior o subterráneos)',
  '(6) OTROS AGENTES NO CLASIFICADOS',
  '(6.61) ANIMALES (Vivos o productos animales)',
  '(7) AGENTES NO CLASIFICADOS POR FALTA DE DATOS',
];

const AC_PARTES_CUERPO = [
  '(1) CABEZA',
  '(1.12) OJO',
  '(2) CUELLO',
  '(3) TRONCO (Incluye espalda, columna vertebral, médula espinal, pélvis)',
  '(3.32) TÓRAX',
  '(3.33) ABDOMEN',
  '(4) MIEMBROS SUPERIORES',
  '(4.46) MANOS',
  '(5) MIEMBROS INFERIORES',
  '(5.56) PIES',
  '(6) UBICACIONES MÚLTIPLES',
  '(7) LESIONES GENERALES U OTRAS',
  'NO APLICA',
];
