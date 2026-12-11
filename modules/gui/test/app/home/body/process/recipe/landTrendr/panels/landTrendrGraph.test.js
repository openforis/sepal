import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(id => id)

const {LandTrendrGraph} = await import('~/app/home/body/process/recipe/landTrendr/panels/landTrendrGraph')
const {landTrendrChart} = await import('~/app/home/body/process/recipe/landTrendr/panels/landTrendrChart')

const chartOf = (years, raw, fitted, isVertex) =>
    landTrendrChart({band: 'nbr', latLng: {lat: 0, lng: 0}, segments: {LandTrendr: [years, raw, fitted, isVertex]}})

const props = () => ({chart: chartOf([2000, 2001, 2002], [10, 20, 30], [11, 21, 31], [1, 0, 1])})

// Drives the component without rendering: React only ever calls these in this
// order, and the assertions are about what lands in state.
const mount = (initialProps = props()) => {
    const graph = new LandTrendrGraph(initialProps)
    graph.state = {}
    graph.setState = update => {
        const partial = typeof update === 'function' ? update(graph.state) : update
        graph.state = {...graph.state, ...partial}
    }
    graph.componentDidMount()
    return graph
}

// The Graph widget compares `data` by reference (widget/graph.jsx), so handing
// it a freshly built array on every render makes dygraph redraw the whole chart
// on every mouse move - which is what the hover flicker was.
it('keeps the same data array while hovering', () => {
    const graph = mount()
    const data = graph.state.data
    expect(data).toBeDefined()
    graph.highlightCallback(null, null, [{x: 0.4}], 1)
    graph.componentDidUpdate(graph.props)
    expect(graph.state.data).toBe(data)
})

it('rebuilds the data when a different pixel is charted', () => {
    const graph = mount()
    const data = graph.state.data
    const nextProps = {chart: chartOf([2010, 2011], [1, 2], [3, 4], [1, 1])}
    const prevProps = graph.props
    graph.props = nextProps
    graph.componentDidUpdate(prevProps)
    expect(graph.state.data).not.toBe(data)
    expect(graph.state.data).toHaveLength(2)
})

it('pins the floating panel to the right when hovering the left half', () => {
    const graph = mount()
    graph.highlightCallback(null, null, [{x: 0.2}], 1)
    expect(graph.state.point.left).toBe(true)
    graph.highlightCallback(null, null, [{x: 0.8}], 1)
    expect(graph.state.point.left).toBe(false)
})

// LandTrendr fits a value for every year in the series, not just the vertices -
// the vertices are only where the trajectory changes slope.
it('plots the fitted trajectory for every year', () => {
    const graph = mount()
    expect(graph.state.data.map(([, , fitted]) => fitted)).toEqual([[11, 0], [21, 0], [31, 0]])
})

it('reports the fitted value on a year that is not a vertex', () => {
    const graph = mount()
    graph.highlightCallback(null, null, [{x: 0.5}], 0)
    expect(graph.state.point).toMatchObject({year: 2000, raw: 10, fitted: 11})
    graph.highlightCallback(null, null, [{x: 0.5}], 1)
    expect(graph.state.point).toMatchObject({year: 2001, raw: 20, fitted: 21})
})
