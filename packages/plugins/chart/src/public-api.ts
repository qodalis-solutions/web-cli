/*
 * Public API Surface of chart
 */

export * from './lib/processors/cli-chart-command-processor';
export * from './lib/chart-utils';
export * from './lib/version';

import { ICliModule } from '@qodalis/cli-core';
import { CliChartCommandProcessor } from './lib/processors/cli-chart-command-processor';
import { API_VERSION } from './lib/version';

export const chartModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-chart',
    processors: [new CliChartCommandProcessor()],
    translations: {
        es: { 'cli.chart.description': 'Dibujar gráficos a partir de datos (--text: en caracteres)' },
        fr: { 'cli.chart.description': 'Dessiner des graphiques à partir de données (--text : en caractères)' },
        de: { 'cli.chart.description': 'Diagramme aus Daten zeichnen (--text: als Zeichen)' },
        pt: { 'cli.chart.description': 'Desenhar gráficos a partir de dados (--text: em caracteres)' },
        it: { 'cli.chart.description': 'Disegnare grafici dai dati (--text: in caratteri)' },
        ja: { 'cli.chart.description': 'データからチャートを描画（--text: 文字で）' },
        ko: { 'cli.chart.description': '데이터를 차트로 그리기 (--text: 문자로)' },
        zh: { 'cli.chart.description': '将数据绘制为图表（--text：用字符）' },
        ru: { 'cli.chart.description': 'Построение графиков из данных (--text: символами)' },
        ro: { 'cli.chart.description': 'Desenare grafice din date (--text: cu caractere)' },
    },
};
