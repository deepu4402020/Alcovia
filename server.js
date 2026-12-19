import {server} from './http.js'

const port = Number(process.env.PORT ?? 8000)
server(new URL('./actions_log.jsonl', import.meta.url)).listen(port, '127.0.0.1', () => {
  console.log('Alcovia tools listening at http://127.0.0.1:' + port)
})
