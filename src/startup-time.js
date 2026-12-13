let startTime;
let markers = [];

module.exports = {
  setStartTime() {
    if (!startTime) {
      startTime = Date.now();
    }
  },
  addMarker(label, dateTime) {
    const t = dateTime ?? Date.now();
    performance.mark(label, { startTime: t - performance.timeOrigin });
    if (!startTime) return;
    markers.push({ label, time: t - startTime });
  },
  importData(data) {
    startTime = data.startTime;
    markers = data.markers;
  },
  exportData() {
    if (!startTime) {
      return undefined;
    }

    return { startTime, markers };
  },
  deleteData() {
    startTime = undefined;
    markers = [];
  }
};
