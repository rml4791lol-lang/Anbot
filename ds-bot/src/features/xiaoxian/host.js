// Public entry of the xiaoxian module (host side). Other modules import from here,
// not from the files inside xiaoxian/host/.
export { install, XIAOXIAN_DIR } from './host/plugin.js'
export { XIAOXIAN_METHOD } from './host/method.js'
