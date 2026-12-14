require('dotenv').config();
const path = require('path');
const express = require('express');
const routes = require('./routes');

const app = express();
app.use(express.json());
app.use('/api', routes);
// Клиентская часть лежит в папке docs (её же публикует GitHub Pages)
app.use(express.static(path.join(__dirname, '..', 'docs')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Аптечный склад: http://localhost:${PORT}`));
