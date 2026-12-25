// Flies a planned trajectory with a geometric tracking controller on SE(3) (Lee, Leok and McClamroch, 2010).
// It only sees its own sensors. Wind is not in the plan, so the feedback has to deal with it.
#include <algorithm>
#include <array>
#include <cmath>
#include <fstream>
#include <iostream>
#include <memory>
#include <string>
#include <vector>

#include <webots/GPS.hpp>
#include <webots/Gyro.hpp>
#include <webots/InertialUnit.hpp>
#include <webots/Motor.hpp>
#include <webots/Robot.hpp>

struct Vec {
  double x = 0, y = 0, z = 0;
  Vec operator+(const Vec &o) const { return {x + o.x, y + o.y, z + o.z}; }
  Vec operator-(const Vec &o) const { return {x - o.x, y - o.y, z - o.z}; }
  Vec operator*(double s) const { return {x * s, y * s, z * s}; }
  double dot(const Vec &o) const { return x * o.x + y * o.y + z * o.z; }
  Vec cross(const Vec &o) const { return {y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x}; }
  double norm() const { return std::sqrt(dot(*this)); }
  Vec unit() const { return *this * (1 / norm()); }
};

// The three body axes, written in world coordinates.
struct Axes {
  Vec x, y, z;
};

struct Drone {
  double mass, gravity, drag, thrustPerSpeed2, torquePerThrust, maxThrust;
  Vec inertia;
  std::array<Vec, 4> motors;  // x and y of the motor, and the direction its drag turns the drone
};

struct Moment {
  Vec pos, vel, acc, jerk;
};

struct Flight {
  Drone drone;
  double rate;
  std::vector<Moment> path;
};

std::istream &operator>>(std::istream &in, Vec &v) { return in >> v.x >> v.y >> v.z; }

Flight readFlight(const std::string &file) {
  std::ifstream in(file);
  Flight f;
  Drone &d = f.drone;
  in >> d.mass >> d.gravity >> d.drag >> d.thrustPerSpeed2 >> d.torquePerThrust >> d.maxThrust >> d.inertia;
  for (Vec &m : d.motors)
    in >> m;
  in >> f.rate;
  for (Moment m; in >> m.pos >> m.vel >> m.acc >> m.jerk;)
    f.path.push_back(m);
  return f;
}

// The plan starts in the air. Before it, rise from the ground with no jump in speed, then settle.
constexpr double RISE = 1.8, SETTLE = 0.7;

Moment planAt(const Flight &f, const Vec &ground, double t) {
  const Vec top = f.path.front().pos;
  if (t < RISE + SETTLE) {
    const double s = std::min(1.0, t / RISE), height = top.z - ground.z;
    Moment m;
    m.pos = {top.x, top.y, ground.z + height * s * s * s * (10 - 15 * s + 6 * s * s)};
    m.vel.z = height * 30 * s * s * (1 - s) * (1 - s) / RISE;
    m.acc.z = height * 60 * s * (1 - s) * (1 - 2 * s) / (RISE * RISE);
    return m;
  }
  const double at = (t - RISE - SETTLE) * f.rate;
  const size_t i = static_cast<size_t>(at);
  if (i + 1 >= f.path.size()) {
    Moment end;
    end.pos = f.path.back().pos;
    return end;
  }
  const Moment &a = f.path[i], &b = f.path[i + 1];
  const double w = at - i;
  auto mix = [w](const Vec &p, const Vec &q) { return p * (1 - w) + q * w; };
  return {mix(a.pos, b.pos), mix(a.vel, b.vel), mix(a.acc, b.acc), mix(a.jerk, b.jerk)};
}

class Pilot {
public:
  Pilot(const Drone &drone, double yaw) : d(drone), yaw(yaw) {}

  std::array<double, 4> thrusts(const Moment &want, const Vec &pos, const Vec &vel, const Axes &body, const Vec &rate,
                                double dt) {
    // Position: ask for the acceleration that closes the error, then the thrust that gives that acceleration.
    const Vec off = want.pos - pos;
    drift = drift + off * (KI * dt);
    if (drift.norm() > MAX_DRIFT)
      drift = drift.unit() * MAX_DRIFT;
    const Vec acc = want.acc + off * KP + (want.vel - vel) * KV + drift;
    const Vec force = (acc + Vec{0, 0, d.gravity}) * d.mass + want.vel * (d.drag * want.vel.norm());
    const double thrust = std::max(0.0, force.dot(body.z));

    // Attitude: point the thrust along that force, and the nose along the track.
    const double turn = turnToward(want.vel, dt);
    Axes aim;
    aim.z = force.unit();
    aim.y = aim.z.cross({std::cos(yaw), std::sin(yaw), 0}).unit();
    aim.x = aim.y.cross(aim.z);
    const Vec tilt = (want.jerk - aim.z * aim.z.dot(want.jerk)) * (d.mass / force.norm());
    const Vec aimRate = {-tilt.dot(aim.y), tilt.dot(aim.x), turn * aim.z.z};

    // The error between the two attitudes, and the wanted rotation, both seen from the drone.
    const Vec wrong = (body.x.cross(aim.x) + body.y.cross(aim.y) + body.z.cross(aim.z)) * 0.5;
    const Vec spin = aim.x * aimRate.x + aim.y * aimRate.y + aim.z * aimRate.z;
    const Vec attitude = {wrong.dot(body.x), wrong.dot(body.y), wrong.dot(body.z)};
    const Vec rateOff = Vec{spin.dot(body.x), spin.dot(body.y), spin.dot(body.z)} - rate;
    const Vec twist = {TILT_GAIN * attitude.x + TILT_DAMP * rateOff.x, TILT_GAIN * attitude.y + TILT_DAMP * rateOff.y,
                       YAW_GAIN * attitude.z + YAW_DAMP * rateOff.z};
    const Vec momentum = {d.inertia.x * rate.x, d.inertia.y * rate.y, d.inertia.z * rate.z};
    const Vec torque = Vec{d.inertia.x * twist.x, d.inertia.y * twist.y, d.inertia.z * twist.z} + rate.cross(momentum);
    return mix(thrust, torque);
  }

private:
  static constexpr double KP = 30, KV = 9.5, KI = 25, MAX_DRIFT = 8;
  static constexpr double TILT_GAIN = 900, TILT_DAMP = 54, YAW_GAIN = 120, YAW_DAMP = 20, MAX_TURN = 7;

  const Drone d;
  double yaw;
  Vec drift;

  // Turns the nose toward the direction of flight and returns how fast it is turning.
  double turnToward(const Vec &vel, double dt) {
    if (std::hypot(vel.x, vel.y) < 0.5)
      return 0;
    const double off = std::remainder(std::atan2(vel.y, vel.x) - yaw, 2 * M_PI);
    const double turn = std::clamp(off * 12, -MAX_TURN, MAX_TURN);
    yaw += turn * dt;
    return turn;
  }

  // Shares thrust and torque out over the motors. When they cannot give everything, tilting comes first because it
  // decides where the drone goes, then thrust, then yaw.
  std::array<double, 4> mix(double thrust, const Vec &torque) const {
    std::array<double, 4> tilt, out;
    for (int i = 0; i < 4; ++i)
      tilt[i] = (torque.x / d.motors[i].y - torque.y / d.motors[i].x) / 4;
    const auto [low, high] = std::minmax_element(tilt.begin(), tilt.end());
    const double fit = std::min(1.0, d.maxThrust / std::max(1e-9, *high - *low));
    const double base = std::clamp(thrust / 4, -*low * fit, d.maxThrust - *high * fit);
    double room = d.maxThrust;
    for (int i = 0; i < 4; ++i) {
      out[i] = base + tilt[i] * fit;
      room = std::min({room, out[i], d.maxThrust - out[i]});
    }
    room = std::max(0.0, room);
    const double turn = std::clamp(torque.z / (4 * d.torquePerThrust), -room, room);
    for (int i = 0; i < 4; ++i)
      out[i] += d.motors[i].z * turn;
    return out;
  }
};

int main(int argc, char **argv) {
  webots::Robot robot;
  const Flight flight = readFlight(argv[1]);
  if (flight.path.empty()) {
    std::cerr << "pilot: no flight plan in " << argv[1] << std::endl;
    return 1;
  }

  const int step = static_cast<int>(robot.getBasicTimeStep());
  webots::GPS *gps = robot.getGPS("gps");
  webots::InertialUnit *imu = robot.getInertialUnit("imu");
  webots::Gyro *gyro = robot.getGyro("gyro");
  gps->enable(step);
  imu->enable(step);
  gyro->enable(step);
  std::array<webots::Motor *, 4> motors;
  for (int i = 0; i < 4; ++i) {
    motors[i] = robot.getMotor("motor " + std::to_string(i));
    motors[i]->setPosition(INFINITY);
    motors[i]->setVelocity(0);
  }

  std::unique_ptr<Pilot> pilot;
  Vec ground, last;
  double begin = 0;
  while (robot.step(step) != -1) {
    const double *p = gps->getValues(), *q = imu->getQuaternion(), *w = gyro->getValues();
    const Vec pos = {p[0], p[1], p[2]};
    if (std::isnan(pos.x) || std::isnan(q[0]))
      continue;
    const double x = q[0], y = q[1], z = q[2], s = q[3];
    const Axes body = {{1 - 2 * (y * y + z * z), 2 * (x * y + s * z), 2 * (x * z - s * y)},
                       {2 * (x * y - s * z), 1 - 2 * (x * x + z * z), 2 * (y * z + s * x)},
                       {2 * (x * z + s * y), 2 * (y * z - s * x), 1 - 2 * (x * x + y * y)}};
    if (!pilot) {
      pilot = std::make_unique<Pilot>(flight.drone, std::atan2(body.x.y, body.x.x));
      ground = last = pos;
      begin = robot.getTime();
    }
    const double dt = step / 1000.0;
    const Vec vel = (pos - last) * (1 / dt);
    last = pos;
    const auto thrust =
      pilot->thrusts(planAt(flight, ground, robot.getTime() - begin), pos, vel, body, {w[0], w[1], w[2]}, dt);
    for (int i = 0; i < 4; ++i)
      motors[i]->setVelocity(std::sqrt(std::max(0.0, thrust[i]) / flight.drone.thrustPerSpeed2));
  }
  return 0;
}
