export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  readonly fade: number;
  readonly size: number;
  readonly color: string;
  readonly text: string;
}

const FALL = 600;
const SPARKS = ["#ffd447", "#ff9a3d", "#fff3c4"] as const;
const MAX_PARTICLES = 160;

export class Effects {
  particles: Particle[] = [];
  private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  dust(x: number, y: number): void {
    this.burst(8, () => ({
      x,
      y: y - 2,
      vx: (this.random() - 0.5) * 180,
      vy: -this.random() * 60,
      fade: 2.6,
      size: 4,
      color: "#9aa3b5",
    }));
  }

  sparks(x: number, y: number, real: boolean): void {
    this.burst(real ? 34 : 10, (index) => {
      const angle = this.random() * Math.PI * 2;
      const speed = (real ? 420 : 200) * (0.3 + this.random());
      return {
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 120,
        fade: real ? 1.4 : 2.4,
        size: real ? 6 : 4,
        color: SPARKS[index % SPARKS.length] ?? SPARKS[0],
      };
    });
  }

  shout(x: number, y: number, text: string, real: boolean, size = real ? 30 : 18, rise = 70): void {
    this.add({ x, y, vx: 0, vy: -rise, life: 1, fade: 0.9, size, color: "#ffd447", text });
  }

  step(dt: number): void {
    for (const particle of this.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += particle.text === "" ? FALL * dt : 0;
      particle.life -= particle.fade * dt;
    }
    this.particles = this.particles.filter(({ life }) => life > 0);
  }

  private burst(count: number, make: (index: number) => Omit<Particle, "life" | "text">): void {
    for (let index = 0; index < count; index += 1) {
      this.add({ ...make(index), life: 1, text: "" });
    }
  }

  private add(particle: Particle): void {
    this.particles = [...this.particles, particle].slice(-MAX_PARTICLES);
  }
}
